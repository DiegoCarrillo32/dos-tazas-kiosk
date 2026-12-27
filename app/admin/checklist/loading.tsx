import { CardListSkeleton, PageHeaderSkeleton } from "../_components/Skeletons";

export default function Loading() {
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl">
      <PageHeaderSkeleton />
      <CardListSkeleton rows={6} />
    </div>
  );
}
