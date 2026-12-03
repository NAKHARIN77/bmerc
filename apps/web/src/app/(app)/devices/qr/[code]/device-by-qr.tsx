"use client";

import { useParams } from "next/navigation";
import { DevicePage } from "../../[id]/device-page";

export function DeviceByQr() {
  const { code } = useParams<{ code: string }>();
  return <DevicePage qr={decodeURIComponent(code).toUpperCase()} />;
}
