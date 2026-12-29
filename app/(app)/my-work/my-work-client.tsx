"use client";

import Link from "next/link";
import { useTranslations, useLocale } from "@/lib/i18n";
import { myWorkDict } from "./i18n";
import { groupsDict } from "../groups/i18n";

export type UpcomingSession = {
  id: string;
  groupId: string;
  sessionDate: string;
  startTime: string | null;
  durationMinutes: number | null;
  schoolName: string | null;
  module: string | null;
  confirmed: boolean;
  isFuture: boolean;
};

// Client only because useTranslations needs LocaleContext -- same split as
// profile-heading.tsx. STILL no interactivity: the upcoming list added below
// is links and text, not a write path. That is deliberate and dated -- see
// the comment on `upcoming` in page.tsx.
export function MyWorkClient({
  hasAnySessions,
  confirmedThisMonth,
  unconfirmedCount,
  monthClosed,
  monthStart,
  groupsAssigned,
  minutesThisMonth,
  sessionsMissingDuration,
  gradeLevel,
  upcoming,
  todayIso,
}: {
  hasAnySessions: boolean;
  confirmedThisMonth: number;
  unconfirmedCount: number;
  monthClosed: boolean;
  monthStart: string;
  groupsAssigned: number;
  minutesThisMonth: number;
  sessionsMissingDuration: number;
  gradeLevel: number | null;
  upcoming: UpcomingSession[];
  todayIso: string;
}) {
  const t = useTranslations(myWorkDict);
  // The module's display name lives in the groups dictionary (module_*), the
  // same label the group page shows. "What's next" used to print the stored
  // code itself ("doctor" for "I Wanna Be a Doctor", item 212's walkthrough).
  const tg = useTranslations(groupsDict);
  const moduleLabel = (m: string) => (`module_${m}` in groupsDict ? tg(`module_${m}`) : m);
  const { locale } = useLocale();

  const monthName = new Date(`${monthStart}T00:00:00Z`).toLocaleDateString(
    locale === "ro" ? "ro-RO" : "en-GB",
    { month: "long", year: "numeric", timeZone: "UTC" },
  );

  // unconfirmed_open puts the month FIRST in its second sentence, and ro-RO
  // month names are lowercase ("decembrie 2026"), so it read ". decembrie
  // 2026 este încă deschisă" (item 212's walkthrough). Capitalised only
  // there: unconfirmed_closed has it mid-sentence, where lowercase is right.
  const monthNameAtSentenceStart = monthName.charAt(0).toLocaleUpperCase(locale) + monthName.slice(1);

  const hours = minutesThisMonth / 60;
  // One decimal only when it isn't whole -- "2 h" reads better than
  // "2.0 h", and "1.5 h" must not round to "2 h".
  const hoursLabel = `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;

  const gradeName = gradeLevel !== null ? t(`grade_name_${gradeLevel}`) : null;

  return (
    <div className="flex w-full flex-col gap-6">
      <div>
        <h1 className="font-display text-brand-pink text-2xl">{t("page_title")}</h1>
        <p className="font-body text-muted mt-1 text-sm">{t("page_subtitle")}</p>
      </div>

      {/* The one thing on this page with a consequence, so it sits above
          the figures and spans the full width rather than becoming a
          fourth small number. At zero it stays a quiet muted line -- a
          green success banner would celebrate an ordinary state. */}
      {unconfirmedCount > 0 ? (
        <p className="font-body text-ink bg-brand-pink/10 rounded-lg px-4 py-3 text-sm">
          {monthClosed
            ? t("unconfirmed_closed", { count: unconfirmedCount, month: monthName })
            : t("unconfirmed_open", { count: unconfirmedCount, month: monthNameAtSentenceStart })}
        </p>
      ) : (
        hasAnySessions && (
          <p className="font-body text-muted text-sm">{t("unconfirmed_none")}</p>
        )
      )}

      {!hasAnySessions ? (
        // One plain line, not a grid of five zeros: zeros read as a
        // broken page, a sentence reads as a true one. The grade still
        // shows below when set -- it's true regardless of allocation.
        <section className="rounded-2xl border border-black/5 bg-white p-section shadow-sm">
          <p className="font-body text-muted text-sm">{t("nothing_allocated")}</p>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
          <Figure label={t("confirmed_this_month")} value={String(confirmedThisMonth)} hint={t("confirmed_hint")} />
          <Figure label={t("groups_assigned")} value={String(groupsAssigned)} />
          <Figure
            label={t("hours_this_month")}
            value={hoursLabel}
            hint={t("hours_caveat")}
            note={
              sessionsMissingDuration > 0
                ? t("hours_incomplete", { count: sessionsMissingDuration })
                : undefined
            }
          />
        </div>
      )}

      {/* State (b), measured 2026-12-10 (item 212): every workshop confirmed
          and none ahead. This section used to DISAPPEAR, which a person
          cannot tell from "it did not load", and nothing left on the page was
          a link. It now stays, says that nothing is scheduled in the app, and
          leads to the groups list -- reachable before only by typing the
          address. */}
      {hasAnySessions && upcoming.length === 0 && (
        <section className="rounded-2xl border border-black/5 bg-white p-section shadow-sm">
          <p className="font-body text-muted text-xs font-bold tracking-wide uppercase">
            {t("upcoming_label")}
          </p>
          <p className="font-body text-muted mt-3 text-sm">{t("upcoming_none")}</p>
          <Link
            href="/groups"
            className="font-body text-brand-pink mt-2 flex min-h-11 items-center text-sm font-semibold"
          >
            {t("upcoming_groups_link")}
          </Link>
        </section>
      )}

      {upcoming.length > 0 && (
        <section className="rounded-2xl border border-black/5 bg-white p-section shadow-sm">
          <p className="font-body text-muted text-xs font-bold tracking-wide uppercase">
            {t("upcoming_label")}
          </p>
          <ul className="mt-3 flex flex-col divide-y divide-black/5">
            {upcoming.map((s) => {
              const isToday = s.sessionDate === todayIso;
              return (
                <li key={s.id}>
                  {/* The whole row is the link, and it is 44px tall -- the
                      same floor the confirm button on the group page now
                      clears. A date that is only readable is not a route. */}
                  <Link
                    href={`/groups/${s.groupId}`}
                    className="flex min-h-11 items-center justify-between gap-3 py-2"
                  >
                    <span className="flex flex-col">
                      <span
                        className={`font-body text-sm ${isToday ? "text-brand-pink font-bold" : "text-ink font-semibold"}`}
                      >
                        {formatDay(s.sessionDate, locale)}
                        {isToday && <span className="ml-1.5 text-xs">{t("upcoming_today")}</span>}
                        {s.startTime && (
                          <span className="text-muted ml-1.5 text-xs font-normal">
                            {s.startTime.slice(0, 5)}
                          </span>
                        )}
                      </span>
                      <span className="font-body text-muted text-xs">
                        {[s.schoolName, s.module ? moduleLabel(s.module) : null].filter(Boolean).join(" · ") || "—"}
                      </span>
                    </span>
                    <span className="font-body text-muted shrink-0 text-xs">
                      {s.confirmed
                        ? t("upcoming_confirmed")
                        : s.isFuture
                          ? t("upcoming_not_yet")
                          : t("upcoming_open")}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {/* Says where the button is, because it is not here. */}
          <p className="font-body text-muted mt-3 text-xs">{t("upcoming_confirm_hint")}</p>
        </section>
      )}

      <section className="rounded-2xl border border-black/5 bg-white p-section shadow-sm">
        <p className="font-body text-muted text-xs font-bold tracking-wide uppercase">
          {t("grade_label")}
        </p>
        {gradeLevel === null ? (
          <p className="font-body text-muted mt-2 text-sm">{t("grade_unset")}</p>
        ) : (
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-ink text-xl">{gradeName}</span>
            <span className="font-body text-muted text-xs">
              {t("grade_level", { level: gradeLevel })}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}

// The caveat under `hours` is the reason `hint` renders at text-xs rather
// than as a footnote: on a card this small it lands at roughly the same
// visual weight as the number itself, which is the point -- it is not
// fine print, it is part of what the figure means.
function Figure({
  label,
  value,
  hint,
  note,
}: {
  label: string;
  value: string;
  hint?: string;
  note?: string;
}) {
  return (
    <section className="flex flex-col rounded-2xl border border-black/5 bg-white p-section shadow-sm">
      <p className="font-body text-muted text-xs font-bold tracking-wide uppercase">{label}</p>
      <p className="font-display text-ink mt-2 text-3xl">{value}</p>
      {hint && <p className="font-body text-muted mt-2 text-xs">{hint}</p>}
      {note && <p className="font-body text-muted mt-1 text-xs italic">{note}</p>}
    </section>
  );
}

// Weekday + day + month, no year: every row in this list is within weeks, and
// "lun., 28 oct." is what somebody checks against their own week.
function formatDay(iso: string, locale: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(
    locale === "ro" ? "ro-RO" : "en-GB",
    { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" },
  );
}
