-- Recipe costing: ingredients with a purchase price, recipes (ingredient
-- quantities per menu item), and the cost of each sold item frozen on the
-- order line so past profit never moves when an ingredient price changes.
--
-- Purely additive: two new tables, one nullable column on order_items and a
-- BEFORE INSERT trigger that fills it. Existing order lines keep
-- unit_cost = NULL ("cost unknown"), which is what they honestly are.

-- ─── Ingredients ───────────────────────────────────────────────────

create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id),
  name text not null,
  category text,
  -- Base unit that recipes are written in.
  unit text not null check (unit in ('g', 'ml', 'unidad')),
  -- How it is bought: "Bolsa 2.26kg", "Caja 1000u"...
  purchase_description text,
  -- Price paid for one purchase (IVA included, as actually paid).
  purchase_price numeric(12, 2) not null default 0 check (purchase_price >= 0),
  -- How many base units one purchase holds (2260 g, 1000 unidades...).
  purchase_quantity numeric(12, 3) not null default 1 check (purchase_quantity > 0),
  unit_cost numeric generated always as (purchase_price / purchase_quantity) stored,
  -- True while the price is a guess that still needs checking.
  is_estimate boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  unique (location_id, name)
);

create index ingredients_location_id_idx on public.ingredients (location_id);

-- ─── Recipes ───────────────────────────────────────────────────────

create table public.recipe_items (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  -- No cascade: an ingredient that is still in a recipe cannot be deleted.
  ingredient_id uuid not null references public.ingredients(id),
  quantity numeric(12, 3) not null check (quantity > 0),
  -- True while the quantity is a guess that still needs checking.
  is_estimate boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  unique (menu_item_id, ingredient_id)
);

create index recipe_items_ingredient_id_idx on public.recipe_items (ingredient_id);

-- ─── RLS: costs are admin information ──────────────────────────────

alter table public.ingredients enable row level security;
alter table public.recipe_items enable row level security;

create policy ingredients_select_admin on public.ingredients
  for select using (location_id = public.get_current_location_id() and public.is_admin());
create policy ingredients_insert_admin on public.ingredients
  for insert with check (location_id = public.get_current_location_id() and public.is_admin());
create policy ingredients_update_admin on public.ingredients
  for update using (location_id = public.get_current_location_id() and public.is_admin())
  with check (location_id = public.get_current_location_id() and public.is_admin());
create policy ingredients_delete_admin on public.ingredients
  for delete using (location_id = public.get_current_location_id() and public.is_admin());

create policy recipe_items_select_admin on public.recipe_items
  for select using (
    public.is_admin()
    and menu_item_id in (select id from public.menu_items where location_id = public.get_current_location_id())
  );
create policy recipe_items_insert_admin on public.recipe_items
  for insert with check (
    public.is_admin()
    and menu_item_id in (select id from public.menu_items where location_id = public.get_current_location_id())
    and ingredient_id in (select id from public.ingredients where location_id = public.get_current_location_id())
  );
create policy recipe_items_update_admin on public.recipe_items
  for update using (
    public.is_admin()
    and menu_item_id in (select id from public.menu_items where location_id = public.get_current_location_id())
  )
  with check (
    public.is_admin()
    and menu_item_id in (select id from public.menu_items where location_id = public.get_current_location_id())
    and ingredient_id in (select id from public.ingredients where location_id = public.get_current_location_id())
  );
create policy recipe_items_delete_admin on public.recipe_items
  for delete using (
    public.is_admin()
    and menu_item_id in (select id from public.menu_items where location_id = public.get_current_location_id())
  );

-- ─── Cost frozen on each sold line ─────────────────────────────────

alter table public.order_items add column unit_cost numeric(12, 2);

comment on column public.order_items.unit_cost is
  'Recipe cost of one unit at the moment the line was created. NULL = the product had no recipe (or the line predates costing).';

-- Current recipe cost of one unit; NULL when the item has no recipe.
create or replace function public.menu_item_unit_cost(p_menu_item_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case when count(r.id) = 0 then null
              else round(sum(r.quantity * i.unit_cost), 2) end
  from public.recipe_items r
  join public.ingredients i on i.id = r.ingredient_id
  where r.menu_item_id = p_menu_item_id;
$$;

revoke all on function public.menu_item_unit_cost(uuid) from public, anon, authenticated;

create or replace function public.order_items_stamp_unit_cost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.unit_cost is null then
    begin
      new.unit_cost := public.menu_item_unit_cost(new.menu_item_id);
    exception when others then
      -- Costing must never block a sale.
      new.unit_cost := null;
    end;
  end if;
  return new;
end;
$$;

revoke all on function public.order_items_stamp_unit_cost() from public, anon, authenticated;

create trigger order_items_stamp_unit_cost
  before insert on public.order_items
  for each row execute function public.order_items_stamp_unit_cost();
