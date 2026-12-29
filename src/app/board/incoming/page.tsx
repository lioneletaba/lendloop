import type { Metadata } from "next";
import { IncomingView } from "@/components/board/IncomingView";

export const metadata: Metadata = { title: "Incoming Requests" };

export default function Page() {
  return <IncomingView />;
}
