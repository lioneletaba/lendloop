import type { Metadata } from "next";
import { CatalogView } from "@/components/board/CatalogView";

export const metadata: Metadata = { title: "All Tools" };

export default function Page() {
  return <CatalogView />;
}
