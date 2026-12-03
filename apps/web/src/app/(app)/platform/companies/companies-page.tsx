"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi } from "@/lib/use-api";
import type { PlatformCompany } from "@/lib/platform";
import { ButtonLink, Chip, ErrorState, Loading, PageHeader, Pills, SearchBar, Table } from "@/components/ui";
import { OwnerOnly } from "../owner-only";

type Filter = "all" | "active" | "suspended" | "closed";
const accessChip = (status: PlatformCompany["status"]) =>
  status === "active" ? <Chip tone="success">Active</Chip> : status === "suspended" ? <Chip tone="danger">Suspended</Chip> : <Chip tone="neutral">Closed</Chip>;

/** Every company on the platform (moved here from the dashboard, 2026-12-04). Open one to see its sites. */
export function CompaniesPage() {
  return (
    <OwnerOnly>
      <Companies />
    </OwnerOnly>
  );
}

function Companies() {
  const router = useRouter();
  const companies = useApi<PlatformCompany[]>("/platform/companies");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  if (companies.error) return <ErrorState error={companies.error} onRetry={companies.reload} />;
  if (!companies.data) return <Loading />;
  const all = companies.data;
  const count = (s: Filter) => (s === "all" ? all.length : all.filter((c) => c.status === s).length);
  const needle = q.trim().toLowerCase();
  const rows = all.filter((c) => (filter === "all" || c.status === filter) && (!needle || c.name.toLowerCase().includes(needle) || (c.billingEmail ?? "").toLowerCase().includes(needle)));

  return (
    <>
      <PageHeader
        title="Companies"
        subtitle={`${all.length} companies on the platform. Open a company to see its sites`}
        actions={<ButtonLink href="/register">+ Add company</ButtonLink>}
      />
      <SearchBar value={q} onChange={setQ} placeholder="Search by company name or billing email" />
      <Pills
        label="Filter by status"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: `All (${count("all")})` },
          { value: "active", label: `Active (${count("active")})` },
          { value: "suspended", label: `Suspended (${count("suspended")})` },
          { value: "closed", label: `Closed (${count("closed")})` },
        ]}
      />
      <Table
        rows={rows}
        rowKey={(c) => c.id}
        onRowClick={(c) => router.push(`/platform/companies/${c.id}`)}
        empty={needle || filter !== "all" ? "No company matches" : "No companies yet"}
        columns={[
          { header: "Company", cell: (c) => <Link className="font-semibold text-info" href={`/platform/companies/${c.id}`}>{c.name}</Link> },
          { header: "Plan", cell: (c) => c.plan?.name ?? "—" },
          { header: "Payment", cell: (c) => c.payment },
          { header: "Sites", cell: (c) => c.sites },
          { header: "Users", cell: (c) => c.usage.users },
          { header: "Open jobs", emphasis: true, cell: (c) => c.jobs.open },
          { header: "Waiting parts", cell: (c) => c.jobs.waitingParts },
          { header: "Cannot repair", cell: (c) => c.jobs.cannotRepair },
          { header: "Status", cell: (c) => accessChip(c.status) },
          {
            header: "",
            className: "text-right",
            cell: (c) => (
              <ButtonLink href={`/platform/companies/${c.id}`} variant="secondary" className="h-8">
                View sites
              </ButtonLink>
            ),
          },
        ]}
      />
    </>
  );
}
