import type { Metadata } from "next";
import { Suspense } from "react";
import { Page } from "@/components/page";
import { SearchView } from "@/components/search-view";

export const metadata: Metadata = { title: "Search" };

export default function SearchPage() {
  return (
    <Page>
      <h1 className="sr-only">Search</h1>
      <Suspense>
        <SearchView />
      </Suspense>
    </Page>
  );
}
