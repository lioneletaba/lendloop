import type { Metadata } from "next";
import { AdminView } from "@/components/board/AdminView";

export const metadata: Metadata = { title: "Admin" };

export default function Page() {
  return <AdminView />;
}
