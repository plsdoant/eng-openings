"use client";

import React, { memo, useMemo } from "react";
import type { Application, ApplicationStatus } from "@/lib/types";
import { draw, html } from "../Art";

const STATIONS: [ApplicationStatus, string][] = [
  ["Saved", "Saved"],
  ["Waiting response", "Waiting"],
  ["Assessment", "Assessment"],
  ["Interviewing", "Interviewing"],
  ["Offer", "Offer"],
];
const HIGH = 6; // rows of boxes before the number has to say the rest

/** The roller line after the belt: open applications by how far they are. */
export const Stations = memo(function Stations({
  applications,
  phone,
  onStage,
}: {
  applications: Application[];
  phone: boolean;
  onStage: (status: ApplicationStatus) => void;
}) {
  const stations = useMemo(() => {
    const across = phone ? 4 : 8;
    const step = phone ? 15 : 17;
    return STATIONS.map(([status, name]) => {
      const count = applications.filter((a) => a.status === status).length;
      let art = "";
      for (let i = 0; i < Math.min(count, across * HIGH); i++)
        art += draw.stage(status, 5 + (i % across) * step, 90 - 12 * (1 + Math.floor(i / across)), step - 1.5, 11.5);
      return { status, name, count, art: art + draw.rollers(400, 90) };
    });
  }, [applications, phone]);
  return (
    <section className="shipped">
      <h2>Your applications</h2>
      <div className="stations">
        {stations.map((s) => (
          <button key={s.status} type="button" onClick={() => onStage(s.status)}>
            <svg width="100%" height="102" aria-hidden="true" dangerouslySetInnerHTML={html(s.art)} />
            <span>
              {s.name} <b>{s.count.toLocaleString("en-US")}</b>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
});
