"use client";

import { useEffect, useState } from "react";

export function AdminPendingMembersBadge() {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/members", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { paymentStatus?: string }[];
      })
      .then((members) => {
        if (!active || !members) return;
        const pending = members.filter((m) => m.paymentStatus === "pending_review").length;
        if (pending > 0) setLabel(`${pending} pending`);
      })
      .catch(() => {
        /* badge is optional */
      });
    return () => {
      active = false;
    };
  }, []);

  if (!label) return null;

  return (
    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
      {label}
    </span>
  );
}
