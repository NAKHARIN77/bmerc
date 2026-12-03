"use client";

import { countries, ROLE_LABEL, ROLES, SITE_ROLES, TEAM_ROLES, type Role } from "@bmerc/shared";
import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/format";
import type { UserRow } from "@/lib/types";
import { Alert, Button, Card, Chip, Field, Input, Select, Table } from "@/components/ui";

// Account support for one company (owner's decision 2026-12-04, "plan A"): fix the company's details and help its
// staff sign in. No customers, jobs or stock here. Each change shows in the company's audit log as the platform owner.

interface Staff {
  users: UserRow[];
  teams: Array<{ id: string; name: string; siteId: string }>;
  sites: Array<{ id: string; name: string }>;
}

/** "Edit details" for the company's name, legal name, billing email and country. */
export function CompanyDetailsForm({ company, onSaved, onCancel }: {
  company: { id: string; name: string; legalName: string | null; billingEmail: string | null; country: string | null };
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const body = { name: text("name"), legalName: text("legalName") || null, billingEmail: text("billingEmail") || null, country: text("country") || undefined };
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await api(`/platform/companies/${company.id}`, { method: "PATCH", body });
      onSaved();
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? null : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 max-w-[720px]">
      {error && <Alert>{error}</Alert>}
      <Field label="Company name" error={fields.name}>
        {(id) => <Input id={id} name="name" defaultValue={company.name} required />}
      </Field>
      <Field label="Legal name (optional)" error={fields.legalName}>
        {(id) => <Input id={id} name="legalName" defaultValue={company.legalName ?? ""} />}
      </Field>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Billing email" error={fields.billingEmail}>
          {(id) => <Input id={id} name="billingEmail" type="email" defaultValue={company.billingEmail ?? ""} />}
        </Field>
        <Field label="Country" error={fields.country}>
          {(id) => (
            <Select id={id} name="country" defaultValue={company.country ?? ""}>
              {!company.country && <option value="">Not set</option>}
              {countries().map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <p className="mb-3 text-xs text-muted">The company sees this change in its audit log, made by the platform owner.</p>
      <div className="flex justify-end gap-2.5">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" busy={busy}>
          Save details
        </Button>
      </div>
    </form>
  );
}

/** The company's staff, with the help the platform owner can give: reset link, invite again, role, on/off. */
export function StaffCard({ companyId }: { companyId: string }) {
  const staff = useApi<Staff>(`/platform/companies/${companyId}/staff`);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<UserRow | null>(null);

  async function act(u: UserRow, path: string, done: string, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(u.id + path);
    setNotice(null);
    try {
      const r = await api<{ emailSent?: boolean }>(`/platform/companies/${companyId}/users/${u.id}/${path}`, { method: "POST" });
      setNotice(r && r.emailSent === false ? { tone: "danger", text: `${done}, but the email could not be sent. Try again later.` } : { tone: "success", text: done });
      staff.reload();
    } catch (e) {
      setNotice({ tone: "danger", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  const d = staff.data;
  const siteName = (id: string) => d?.sites.find((s) => s.id === id)?.name ?? "—";
  const where = (u: UserRow) => (u.team ? `${u.team.name} · ${siteName(u.team.siteId)}` : u.siteIds.length ? u.siteIds.map(siteName).join(", ") : u.role === "company_admin" ? "All sites" : "—");
  const status = (u: UserRow) =>
    !u.isActive ? <Chip tone="neutral">Deactivated</Chip> : u.status === "invited" ? <Chip tone="warn">Invited</Chip> : <Chip tone="success">Active</Chip>;

  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-base">Staff</b>
        <span className="text-xs text-muted">Help staff sign in or fix their role. You never see or set their password.</span>
      </div>
      {notice && (
        <div className="mt-3">
          <Alert tone={notice.tone}>{notice.text}</Alert>
        </div>
      )}
      <div className="mt-4">
        {staff.error ? (
          <Alert>{errorMessage(staff.error)}</Alert>
        ) : !d ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <Table
            rows={d.users}
            rowKey={(u) => u.id}
            empty="No staff yet"
            columns={[
              {
                header: "Name",
                cell: (u) => (
                  <span>
                    <b className="block text-ink">{u.fullName}</b>
                    <span className="text-xs text-muted">{u.email}</span>
                  </span>
                ),
              },
              { header: "Role", cell: (u) => (u.role ? ROLE_LABEL[u.role] : "—") },
              { header: "Team / sites", cell: where },
              { header: "Last login", cell: (u) => (u.lastLoginAt ? fmtDate(u.lastLoginAt) : "Never") },
              { header: "Status", cell: status },
              {
                header: "",
                className: "text-right",
                cell: (u) => (
                  <div className="flex flex-wrap justify-end gap-2">
                    {u.isActive && u.status === "active" && (
                      <Button
                        variant="secondary"
                        className="h-8"
                        icon="mail"
                        busy={busy === u.id + "send-password-reset"}
                        onClick={() => act(u, "send-password-reset", `Password reset link sent to ${u.email}`, `Email ${u.email} a link to choose a new password?`)}
                      >
                        Send reset link
                      </Button>
                    )}
                    {u.isActive && u.status === "invited" && (
                      <Button variant="secondary" className="h-8" icon="send" busy={busy === u.id + "resend-invite"} onClick={() => act(u, "resend-invite", `Invite sent again to ${u.email}`)}>
                        Resend invite
                      </Button>
                    )}
                    <Button variant="secondary" className="h-8" icon="pencil" onClick={() => (setNotice(null), setEditing(u))}>
                      Edit
                    </Button>
                    {u.isActive ? (
                      <Button
                        variant="danger"
                        className="h-8"
                        busy={busy === u.id + "deactivate"}
                        onClick={() => act(u, "deactivate", `${u.fullName} was deactivated`, `Deactivate ${u.fullName}? They are signed out and cannot log in until turned back on.`)}
                      >
                        Deactivate
                      </Button>
                    ) : (
                      <Button variant="secondary" className="h-8" busy={busy === u.id + "activate"} onClick={() => act(u, "activate", `${u.fullName} can log in again`)}>
                        Activate
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>
      {editing && d && (
        <EditUser
          key={editing.id}
          companyId={companyId}
          user={editing}
          staff={d}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null);
            setNotice({ tone: "success", text: `${name} was updated` });
            staff.reload();
          }}
        />
      )}
    </Card>
  );
}

/** Name and role. Technicians need a team; site managers and stock keepers need at least one site. */
function EditUser({ companyId, user, staff, onClose, onSaved }: { companyId: string; user: UserRow; staff: Staff; onClose: () => void; onSaved: (name: string) => void }) {
  const [fullName, setFullName] = useState(user.fullName);
  const [role, setRole] = useState<Role>(user.role ?? "technician");
  const [teamId, setTeamId] = useState(user.teamId ?? "");
  const [siteIds, setSiteIds] = useState<string[]>(user.siteIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const needsTeam = TEAM_ROLES.includes(role);
  const needsSites = SITE_ROLES.includes(role);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await api(`/platform/companies/${companyId}/users/${user.id}`, {
        method: "PATCH",
        body: { fullName: fullName.trim(), role, teamId: needsTeam ? teamId || null : null, siteIds: needsSites ? siteIds : [] },
      });
      onSaved(fullName.trim());
    } catch (err) {
      const byField = err instanceof ApiError ? err.fieldErrors() : {};
      setFields(byField);
      setError(Object.keys(byField).length ? null : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="mt-4 max-w-[720px] rounded-xl bg-field p-4">
      <b className="text-sm text-navy">Edit {user.fullName}</b>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="mt-3 grid gap-x-4 sm:grid-cols-2">
        <Field label="Full name" error={fields.fullName}>
          {(id) => <Input id={id} className="bg-white" value={fullName} onChange={(e) => setFullName(e.target.value)} />}
        </Field>
        <Field label="Role" error={fields.role}>
          {(id) => (
            <Select id={id} className="bg-white" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {needsTeam && (
        <Field label="Team" error={fields.teamId}>
          {(id) => (
            <Select id={id} className="bg-white" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">Pick a team</option>
              {staff.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {staff.sites.find((s) => s.id === t.siteId)?.name ?? ""}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {needsSites && (
        <fieldset className="mb-4">
          <legend className="mb-1.5 text-xs font-medium text-muted">Sites</legend>
          <div className="flex flex-wrap gap-2">
            {staff.sites.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                <input type="checkbox" checked={siteIds.includes(s.id)} onChange={(e) => setSiteIds((v) => (e.target.checked ? [...v, s.id] : v.filter((x) => x !== s.id)))} />
                {s.name}
              </label>
            ))}
          </div>
          {fields.siteIds && <p className="mt-1 text-xs text-danger">{fields.siteIds}</p>}
        </fieldset>
      )}
      <div className="flex justify-end gap-2.5">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" busy={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
