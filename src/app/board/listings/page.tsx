import type { Metadata } from "next";
import { ListingsView } from "@/components/board/ListingsView";

export const metadata: Metadata = { title: "My Listings" };

export default function Page() {
  return <ListingsView />;
}
