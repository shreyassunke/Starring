import type { Metadata } from "next";
import { LogbookView } from "@/components/logbook-view";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "Logbook" };

export default function LogbookPage() {
  return (
    <Page>
      <LogbookView />
    </Page>
  );
}
