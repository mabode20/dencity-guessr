import { notFound } from "next/navigation";
import RegionReviewer from "@/components/RegionReviewer";

export const dynamic = "force-dynamic";

export default function RegionReviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <RegionReviewer />;
}
