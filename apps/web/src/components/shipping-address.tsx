"use client";

import { useState, type ReactNode } from "react";
import { addressLines } from "@/lib/address";
import type { ShippingAddress } from "@/lib/types";
import { Button, ButtonLink, Card } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";

interface Recipient {
  name: string;
  contact?: string | null;
  phone?: string | null;
  address: ShippingAddress;
}

/** The text a courier form or a parcel label needs, one item per line. */
const asText = ({ name, contact, phone, address }: Recipient) =>
  [name, contact, ...addressLines(address), phone ? `Tel. ${phone}` : null].filter(Boolean).join("\n");

/** Copies the whole address (name, contact, lines, phone) for pasting into a courier's form or a chat. */
export function CopyAddressButton(props: Recipient) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      className="h-9"
      icon={copied ? "check" : "clipboard"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(asText(props));
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : "Copy address"}
    </Button>
  );
}

function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-[#e6f0f8] text-info" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <div className="min-w-0">
        <div className="text-xs text-muted">{label}</div>
        <div className="text-sm text-ink">{children}</div>
      </div>
    </div>
  );
}

/** Recipient on the left, address on the right (stacked on a phone). Nothing when no address line is set. */
export function AddressBlock({ name, contact, phone, address }: Recipient) {
  const lines = addressLines(address);
  if (!lines.length) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="flex flex-col gap-3">
        <Row icon="building" label="Company">
          <b>{name}</b>
        </Row>
        {contact && (
          <Row icon="user" label="Contact person">
            {contact}
          </Row>
        )}
        {phone && (
          <Row icon="phone" label="Phone">
            <a className="font-semibold text-info hover:underline" href={`tel:${phone.replace(/[^+\d]/g, "")}`}>
              {phone}
            </a>
          </Row>
        )}
      </div>
      <Row icon="pin" label="Address">
        <address className="not-italic leading-relaxed">
          {lines.map((l, i) => (
            <span key={i} className={`block ${i === lines.length - 1 && address.country === l ? "font-semibold" : ""}`}>
              {l}
            </span>
          ))}
        </address>
      </Row>
    </div>
  );
}

/** "Shipping address" card on the customer page. */
export function ShippingCard({ customer: c, canEdit }: { customer: ShippingAddress & { id: string; name: string; contactName: string | null; phone: string | null }; canEdit: boolean }) {
  const has = addressLines(c).length > 0;
  const who = { name: c.name, contact: c.contactName, phone: c.phone, address: c };
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <b className="flex items-center gap-2 text-base">
          <Icon name="truck" size={18} className="text-info" />
          Shipping address
        </b>
        {has ? (
          <CopyAddressButton {...who} />
        ) : (
          canEdit && (
            <ButtonLink href={`/customers/${c.id}/edit`} variant="secondary" className="h-9">
              Add address
            </ButtonLink>
          )
        )}
      </div>
      <div className="mt-4">{has ? <AddressBlock {...who} /> : <p className="text-sm text-muted">No shipping address yet. Add one so repaired devices can be sent back.</p>}</div>
    </Card>
  );
}
