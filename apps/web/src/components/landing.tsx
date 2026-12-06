"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useApi } from "@/lib/use-api";
import { openCookieSettings } from "@/lib/cookie-consent";
import { LandingSupport } from "@/components/support-chat";
import { Icon, type IconName } from "@/components/icons";
import { SOCIAL_LABEL, SOCIAL_NETWORKS, SocialIcon, type SocialNetwork } from "@/components/social-icons";

interface Plan {
  code: string;
  name: string;
  priceCents: number;
  currency: string;
  features: string[];
}

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

const btn = "inline-flex h-11 items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold shadow-[0_1px_2px_rgba(0,0,0,.05)] transition-colors";
const primary = `${btn} bg-primary text-white hover:bg-navy`;
const secondary = `${btn} bg-field text-navy hover:bg-soft`;
const light = `${btn} bg-white text-navy hover:bg-field`;
const wrap = "mx-auto w-full max-w-[1200px] px-4 sm:px-6";

const FEATURES: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "grid", title: "Technician bench board", text: "Every job on one board: To Do, In Repair, Waiting for Parts, Cannot Repair, QC. Drag a card or press a button to move it on." },
  { icon: "camera", title: "Repair photos", text: "Technicians take photos with their phone: where it is broken, the repair in progress and the result. Click to see them full size." },
  { icon: "qr", title: "QR label and device history", text: "Each repaired miner gets a QR label. Scan it next time to see every past repair, the boards changed and the photos." },
  { icon: "box", title: "Spare parts and stock", text: "Stock for every site. Technicians ask for parts, the stock keeper approves, and parts used go on the job and the invoice." },
  { icon: "users", title: "Customers and shipping", text: "Customer contacts, every device they send in, and the shipping address ready to copy when the device goes back." },
  { icon: "dollar", title: "Repair invoices", text: "Bill the customer for labour and the parts used, record payments and see what is still unpaid." },
  { icon: "chart", title: "Reports", text: "Jobs completed, turnaround time and the work of each technician, by site and by month." },
  { icon: "shield", title: "Right access for each role", text: "Admins see the whole company, a technician sees only their own jobs. Every view of customer data is logged." },
];

const STEPS: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "clipboard", title: "Receive the device", text: "Record the customer, model, serial and fault. Assign a technician." },
  { icon: "wrench", title: "Repair and test", text: "Start the repair, write notes, take photos, mark chips on the chip map and ask for parts." },
  { icon: "check", title: "Pass QC", text: "When every test passes, the job goes to QC and a QR label is ready to print." },
  { icon: "truck", title: "Return and bill", text: "Copy the shipping address, send the device back and invoice the customer." },
];

const ROLES: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "building", title: "Company admin", text: "Sites, staff, customers, invoices and the plan." },
  { icon: "pin", title: "Site manager", text: "Runs one or more sites: jobs, stock and staff there." },
  { icon: "users", title: "Head technician", text: "Shares out the work and follows the whole team." },
  { icon: "wrench", title: "Technician", text: "Repairs, tests, photos and part requests for their own jobs." },
  { icon: "box", title: "Stock keeper", text: "Stock in, counts, transfers and part requests." },
];

const FAQ: Array<[string, string]> = [
  ["Do my customers need an account?", "No. Customers never log in. Your staff record their details and the devices they send in."],
  ["Which miners does it support?", "Any miner. Common models such as Antminer and Whatsminer come with their hashboard layout for the chip map."],
  ["Can I run several repair sites?", "Yes. Each site has its own stock and teams, and the admin sees all of them together."],
  ["Does it work on a phone?", "Yes. Technicians use it on a phone at the bench: scan QR labels, take photos and update jobs."],
  ["Is our data kept apart from other companies?", "Yes. Each company only ever sees its own data, and the database itself enforces it."],
];

/** Public landing page: what BMERC does, how a repair flows through it, who uses it, and the plans. */
export function Landing() {
  const plans = useApi<Plan[]>("/plans");
  const social = useApi<Partial<Record<SocialNetwork, string>>>("/social-links");
  return (
    <div className="min-h-screen bg-page">
      <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
        <div className={`${wrap} flex h-[68px] items-center justify-between`}>
          <Link href="/" className="flex items-center gap-2 text-navy">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white">
              <Icon name="wrench" size={18} />
            </span>
            <b className="text-lg">BMERC</b>
          </Link>
          <nav className="flex items-center gap-3 text-sm text-muted sm:gap-6">
            <a href="#features" className="hidden hover:text-navy md:inline">
              Features
            </a>
            <a href="#how" className="hidden hover:text-navy md:inline">
              How it works
            </a>
            <a href="#packages" className="hidden hover:text-navy md:inline">
              Pricing
            </a>
            <a href="#faq" className="hidden hover:text-navy lg:inline">
              FAQ
            </a>
            <Link href="/login" className={secondary}>
              Log in
            </Link>
            <Link href="/register" className={`${primary} hidden sm:inline-flex`}>
              Get started
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="bg-[linear-gradient(rgba(2,36,72,.88),rgba(2,36,72,.92)),url(/landing-bg.jpg)] bg-cover bg-center">
        <div className={`${wrap} grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-[1.1fr_1fr]`}>
          <div>
            <span className="mb-5 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-[#cfe3f5]">
              <Icon name="wrench" size={14} /> For Bitcoin miner repair centers
            </span>
            <h1 className="mb-5 text-[34px] font-bold leading-[1.15] text-white sm:text-5xl">Run your miner repair center from one place</h1>
            <p className="mb-7 max-w-[560px] text-lg leading-relaxed text-[#dbe6f2]">
              From the moment a miner arrives to the day it goes back: jobs, technicians, photos, spare parts, QR labels and invoices, all in one simple system.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/register" className={`${light} h-12 px-6`}>
                Get started <Icon name="arrowRight" size={16} />
              </Link>
              <a href="#how" className={`${btn} h-12 border border-white/30 px-6 text-white hover:bg-white/10`}>
                See how it works
              </a>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-[#cfe3f5]">
              {["Works on phone and computer", "Every company's data kept apart", "Monthly plan, no setup work"].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <Icon name="check" size={16} className="text-[#6ee7b7]" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <BoardPreview />
        </div>
      </section>

      {/* Quick strip */}
      <section className="border-b border-line bg-white">
        <div className={`${wrap} grid grid-cols-2 gap-4 py-6 md:grid-cols-4`}>
          {(
            [
              ["grid", "Bench board", "All jobs by stage"],
              ["camera", "Repair photos", "Before, during, after"],
              ["qr", "QR history", "Scan to see past repairs"],
              ["box", "Multi-site stock", "Parts where you need them"],
            ] as Array<[IconName, string, string]>
          ).map(([icon, title, text]) => (
            <div key={title} className="flex items-center gap-3">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-[#e6f0f8] text-info">
                <Icon name={icon} size={20} />
              </span>
              <div>
                <b className="block text-sm text-navy">{title}</b>
                <span className="text-xs text-muted">{text}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20 py-16 sm:py-20">
        <div className={wrap}>
          <SectionHead kicker="Features" title="Everything a repair center needs" text="Built around the daily work of a miner repair shop, so your team spends time repairing, not chasing paper." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.05)] transition-shadow hover:shadow-[0_6px_20px_rgba(0,99,152,.12)]">
                <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-[#e6f0f8] text-info">
                  <Icon name={f.icon} size={22} />
                </span>
                <h3 className="mb-2 text-base font-bold text-navy">{f.title}</h3>
                <p className="text-sm leading-relaxed text-muted">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="scroll-mt-20 bg-white py-16 sm:py-20">
        <div className={wrap}>
          <SectionHead kicker="How it works" title="One job, four simple steps" text="Every repair follows the same path, so anyone on the team knows where each miner is." />
          <ol className="grid gap-6 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative">
                {i < STEPS.length - 1 && <span className="absolute left-[60px] right-[-12px] top-6 hidden h-0.5 bg-line md:block" aria-hidden="true" />}
                <div className="relative mb-4 flex items-center gap-3">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white">
                    <Icon name={s.icon} size={22} />
                  </span>
                  <span className="text-xs font-bold uppercase tracking-wide text-info">Step {i + 1}</span>
                </div>
                <h3 className="mb-1.5 text-base font-bold text-navy">{s.title}</h3>
                <p className="text-sm leading-relaxed text-muted">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Roles */}
      <section className="py-16 sm:py-20">
        <div className={wrap}>
          <SectionHead kicker="For the whole team" title="Each person sees what they need" text="Give every member of staff their own login. The menu and the data follow their role." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {ROLES.map((r) => (
              <div key={r.title} className="rounded-xl border border-line bg-white p-5">
                <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#e6f0f8] text-info">
                  <Icon name={r.icon} size={20} />
                </span>
                <b className="block text-navy">{r.title}</b>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{r.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 flex items-center gap-2 text-sm text-muted">
            <Icon name="lock" size={16} className="text-info" /> Customers never need an account.
          </p>
        </div>
      </section>

      {/* Pricing */}
      <section id="packages" className="scroll-mt-20 bg-white py-16 sm:py-20">
        <div className={wrap}>
          <SectionHead kicker="Pricing" title="Simple monthly plans" text="Pick a plan for the size of your center. Change it at any time." />
          <div className="mx-auto grid max-w-[880px] gap-5 md:grid-cols-2">
            {(plans.data ?? []).map((p, i, all) => {
              const top = i === all.length - 1;
              return (
                <div key={p.code} className={`relative rounded-2xl border bg-white p-7 ${top ? "border-primary shadow-[0_10px_30px_rgba(2,36,72,.12)]" : "border-line"}`}>
                  {top && all.length > 1 && <span className="absolute -top-3 left-7 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-white">Most complete</span>}
                  <b className="text-lg text-navy">{p.name}</b>
                  <div className="my-3 flex items-baseline gap-1">
                    <span className="text-[36px] font-bold text-navy">{money(p.priceCents, p.currency)}</span>
                    <span className="text-muted">/ month</span>
                  </div>
                  <ul className="my-5 flex flex-col gap-2.5 text-sm text-ink">
                    {p.features.map((f) => (
                      <li key={f} className="flex gap-2.5">
                        <Icon name="check" size={18} className="mt-px flex-none text-success" />
                        {f}
                      </li>
                    ))}
                  </ul>
                  <Link href="/register" className={`${top ? primary : secondary} w-full`}>
                    Get started
                  </Link>
                </div>
              );
            })}
          </div>
          {plans.data && <p className="mt-4 text-center text-xs text-muted">Prices in USD, before VAT. VAT depends on the country of your company.</p>}
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-20 py-16 sm:py-20">
        <div className={`${wrap} max-w-[860px]`}>
          <SectionHead kicker="FAQ" title="Questions we often get" />
          <div className="flex flex-col gap-3">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group rounded-xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-navy">
                  {q}
                  <Icon name="plus" size={18} className="flex-none text-info transition-transform group-open:rotate-45" />
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-muted">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Call to action */}
      <section className="px-4 pb-16 sm:px-6">
        <div className="mx-auto flex max-w-[1200px] flex-col items-start justify-between gap-6 rounded-2xl bg-primary px-6 py-10 sm:px-12 md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-bold text-white sm:text-3xl">Ready to organise your repair center?</h2>
            <p className="mt-2 text-[#dbe6f2]">Register your company, add your sites and staff, and receive your first device today.</p>
          </div>
          <Link href="/register" className={`${light} h-12 flex-none px-6`}>
            Get started <Icon name="arrowRight" size={16} />
          </Link>
        </div>
      </section>

      <footer id="contact" className="bg-navy pb-8 pt-14 text-[#c9d6e5]">
        <div className={`${wrap} grid gap-10 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1.3fr_1fr]`}>
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white">
                <Icon name="wrench" size={18} />
              </span>
              <b className="text-lg text-white">BMERC</b>
            </div>
            <p className="mt-4 max-w-[340px] leading-relaxed">Bitcoin mining equipment repair center management, built for repair operations.</p>
            <SocialRow links={social.data} />
          </div>
          <FootCol title="Product">
            <FootLink icon="grid" href="#features">
              Features
            </FootLink>
            <FootLink icon="list" href="#how">
              How it works
            </FootLink>
            <FootLink icon="dollar" href="#packages">
              Pricing
            </FootLink>
            <FootLink icon="arrowRight" href="/login">
              Log in
            </FootLink>
          </FootCol>
          {/* The company behind BMERC (owner's details, 2026-12-04). */}
          <FootCol title="Contact">
            <FootItem icon="building">Hidden Mines Co., Ltd.</FootItem>
            <FootItem icon="pin">Chiang Mai, Thailand</FootItem>
            <FootLink icon="mail" href="mailto:amnart.plonrit@gmail.com">
              amnart.plonrit@gmail.com
            </FootLink>
            <FootLink icon="globe" href="https://www.taastester.com/">
              www.taastester.com
            </FootLink>
          </FootCol>
          <FootCol title="Legal">
            <FootLink icon="shield" href="/privacy">
              Privacy policy
            </FootLink>
            <FootLink icon="doc" href="/terms">
              Terms of service
            </FootLink>
            <button type="button" onClick={openCookieSettings} className="flex items-center gap-2.5 text-left hover:text-white">
              <Icon name="cookie" size={17} className="flex-none text-[#7fb3d9]" />
              Cookie settings
            </button>
          </FootCol>
        </div>
        <div className={`${wrap} mt-10`}>
          <p className="border-t border-[#1d3b5f] pt-5 text-[13px]">© 2026 Hidden Mines Co., Ltd. All rights reserved.</p>
        </div>
      </footer>
      <LandingSupport />
    </div>
  );
}

function SectionHead({ kicker, title, text }: { kicker: string; title: string; text?: string }) {
  return (
    <div className="mx-auto mb-10 max-w-[680px] text-center">
      <span className="text-xs font-bold uppercase tracking-wider text-info">{kicker}</span>
      <h2 className="mt-2 text-[28px] font-bold leading-tight text-navy sm:text-[34px]">{title}</h2>
      {text && <p className="mt-3 leading-relaxed text-muted">{text}</p>}
    </div>
  );
}

/** A small, static picture of the bench board for the hero (not live data). */
function BoardPreview() {
  const cols: Array<{ name: string; tone: string; cards: Array<[string, string, string?]> }> = [
    { name: "To Do", tone: "bg-[#fef3c7] text-warn", cards: [["TK-0148", "Antminer S19 Pro", "No hashrate"], ["TK-0149", "Whatsminer M30S", "Fan error"]] },
    { name: "In Repair", tone: "bg-[#dbeafe] text-info", cards: [["TK-0146", "Antminer S19j Pro", "Hashboard 2"]] },
    { name: "QC", tone: "bg-[#d1fae5] text-success", cards: [["TK-0141", "Antminer S19 XP", "QR ready"]] },
  ];
  return (
    <div className="hidden rounded-2xl bg-white/95 p-4 shadow-[0_20px_50px_rgba(0,0,0,.35)] lg:block" aria-hidden="true">
      <div className="mb-3 flex items-center justify-between">
        <b className="text-sm text-navy">Technician Bench Board</b>
        <span className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#fca5a5]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#fcd34d]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#6ee7b7]" />
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {cols.map((c) => (
          <div key={c.name} className="rounded-lg bg-soft p-2">
            <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-semibold text-navy">
              {c.name}
              <span className="rounded-full bg-white px-1.5">{c.cards.length}</span>
            </div>
            {c.cards.map(([no, model, note]) => (
              <div key={no} className="mb-2 rounded-md bg-white p-2 shadow-[0_1px_2px_rgba(0,0,0,.06)]">
                <div className="text-[10px] font-semibold text-info">{no}</div>
                <div className="text-[11px] font-semibold text-navy">{model}</div>
                <span className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${c.tone}`}>{note}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 rounded-lg bg-field p-2 text-[11px] text-navy">
        <Icon name="camera" size={14} className="text-info" /> 3 repair photos added to TK-0146
      </div>
    </div>
  );
}

/** BMERC's social pages, set by the platform owner (Social links). Nothing shows until at least one is set. */
function SocialRow({ links }: { links?: Partial<Record<SocialNetwork, string>> }) {
  const set = SOCIAL_NETWORKS.filter((n) => links?.[n]?.startsWith("https://"));
  if (!set.length) return null;
  return (
    <ul className="mt-5 flex flex-wrap gap-2.5" aria-label="BMERC on social media">
      {set.map((n) => (
        <li key={n}>
          <a
            href={links![n]}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`BMERC on ${SOCIAL_LABEL[n]}`}
            title={SOCIAL_LABEL[n]}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <SocialIcon network={n} />
          </a>
        </li>
      ))}
    </ul>
  );
}

function FootCol({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <b className="text-white">{title}</b>
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </div>
  );
}

function FootItem({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <span className="flex items-start gap-2.5">
      <Icon name={icon} size={17} className="mt-0.5 flex-none text-[#7fb3d9]" />
      <span>{children}</span>
    </span>
  );
}

function FootLink({ icon, href, children }: { icon: IconName; href: string; children: ReactNode }) {
  const cls = "flex items-center gap-2.5 hover:text-white";
  const body = (
    <>
      <Icon name={icon} size={17} className="flex-none text-[#7fb3d9]" />
      {children}
    </>
  );
  const external = href.startsWith("http");
  return href.startsWith("#") || href.startsWith("mailto:") || external ? (
    <a href={href} className={cls} {...(external ? { target: "_blank", rel: "noopener" } : {})}>
      {body}
    </a>
  ) : (
    <Link href={href} className={cls}>
      {body}
    </Link>
  );
}
