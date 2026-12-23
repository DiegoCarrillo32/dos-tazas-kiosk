import { PageHeaderSkeleton, StatCardsSkeleton, TableSkeleton } from "../_components/Skeletons";

export default function Loading() {
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <PageHeaderSkeleton />
      <StatCardsSkeleton />
      <TableSkeleton cols={6} />
    </div>
  );
}
