import "server-only";
import { siteConfig } from "@/config/site";
import { packageTranslation, serviceTranslation } from "@/i18n/catalog";
import { interpolate, type Locale } from "@/i18n/config";
import { dictionaries } from "@/i18n/dictionaries";
import { isEmailConfigured, sendEmail } from "@/lib/email/send";
import { formatPrice, formatSlotRange } from "@/lib/format";
import { getBusinessTimezone } from "@/lib/scheduling";
import { createAdminClient } from "@/lib/supabase/admin";

const ownerEmail = () => process.env.OWNER_EMAIL || siteConfig.contactEmail;

/** Google Calendar "add event" link, so both sides can save the call in one click. */
function calendarLink(title: string, startsAt: string, endsAt: string, details: string): string {
  const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${stamp(startsAt)}/${stamp(endsAt)}`,
    details,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** The client writes some of these values, so they never go into the email as HTML. */
function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function layout(body: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.6;color:#12151c">${body}</div>`;
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 16px 4px 0;color:#6b7385">${label}</td><td style="padding:4px 0"><strong>${escapeHtml(value)}</strong></td></tr>`;
}

function table(rows: string[]): string {
  return `<table style="border-collapse:collapse;margin-bottom:16px">${rows.join("")}</table>`;
}

function paragraph(html: string): string {
  return `<p style="margin:0 0 16px">${html}</p>`;
}

function link(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}">${label}</a>`;
}

async function loadBooking(bookingId: string) {
  const supabase = createAdminClient();

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, starts_at, ends_at, deposit_cents, currency, project_notes, customer_id, package_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) throw new Error(`Booking ${bookingId} was not found.`);

  const [{ data: customer }, { data: servicePackage }] = await Promise.all([
    supabase.from("customers").select("email, full_name, company").eq("id", booking.customer_id).maybeSingle(),
    supabase.from("service_packages").select("slug, name, service_id").eq("id", booking.package_id).maybeSingle(),
  ]);
  if (!customer) throw new Error(`Booking ${bookingId} has no customer.`);

  const { data: service } = servicePackage
    ? await supabase.from("services").select("slug, name").eq("id", servicePackage.service_id).maybeSingle()
    : { data: null };

  const timezone = await getBusinessTimezone();
  const { starts_at: startsAt, ends_at: endsAt } = booking;

  return {
    booking,
    customer,
    call: startsAt && endsAt ? { startsAt, endsAt } : null,
    /** Null when the client chose no time. */
    when: (locale: Locale) => (startsAt && endsAt ? formatSlotRange(startsAt, endsAt, timezone, locale) : null),
    paid: (locale: Locale) => formatPrice(booking.deposit_cents, booking.currency, locale),
    packageName: (locale: Locale) =>
      [
        service && (serviceTranslation(service.slug, locale)?.name ?? service.name),
        servicePackage && (packageTranslation(servicePackage.slug, locale)?.name ?? servicePackage.name),
      ]
        .filter(Boolean)
        .join(" "),
  };
}

type LoadedBooking = Awaited<ReturnType<typeof loadBooking>>;

/** Confirms the time to the client and says who to write to if they need to change it. */
function sendToClient(details: LoadedBooking, locale: Locale): Promise<boolean> {
  const { booking, customer, call } = details;
  const t = dictionaries[locale].emails;
  const when = details.when(locale);
  const name = details.packageName(locale);
  const contact = link(`mailto:${siteConfig.contactEmail}`, siteConfig.contactEmail);

  return sendEmail({
    to: customer.email,
    replyTo: ownerEmail(),
    subject: when ? interpolate(t.subjectScheduled, { when }) : interpolate(t.subjectUnscheduled, { name }),
    html: layout(
      [
        paragraph(escapeHtml(interpolate(t.greeting, { name: customer.full_name }))),
        paragraph(when ? `${t.introScheduled}<br><strong>${escapeHtml(when)}</strong>` : t.introUnscheduled),
        table([row(t.package, name), row(t.paid, details.paid(locale))]),
        paragraph(interpolate(t.remaining, { fee: details.paid(locale) })),
        when ? paragraph(interpolate(t.change, { email: contact })) : "",
        call
          ? paragraph(
              link(
                calendarLink(
                  interpolate(t.calendarTitle, { business: siteConfig.name, name }),
                  call.startsAt,
                  call.endsAt,
                  `${siteConfig.name} · ${siteConfig.contactEmail}`,
                ),
                t.addToCalendar,
              ),
            )
          : "",
        process.env.SITE_URL ? paragraph(link(`${process.env.SITE_URL}/booking/${booking.id}`, t.viewBooking)) : "",
      ].join(""),
    ),
  });
}

/** Tells the owner who paid, how much and for what time. */
function sendToOwner(details: LoadedBooking, isConflict = false): Promise<boolean> {
  const { booking, customer, call } = details;
  const when = details.when("es");
  const name = details.packageName("es");
  const paid = details.paid("es");

  const title = isConflict
    ? "Pago recibido, pero el horario ya estaba ocupado"
    : when
      ? "Pago recibido y llamada agendada"
      : "Pago recibido, falta acordar el horario";

  const nextStep = isConflict
    ? "Hay que ofrecerle otro horario o devolverle el dinero. "
    : call
      ? `${link(
          calendarLink(
            `Llamada: ${name}`,
            call.startsAt,
            call.endsAt,
            `Llamada con ${customer.full_name} (${customer.email}).`,
          ),
          "Agregar a tu calendario",
        )} · `
      : "";

  return sendEmail({
    to: ownerEmail(),
    replyTo: customer.email,
    subject: `${isConflict ? "REVISAR: " : ""}${customer.full_name} pagó ${paid} · ${when ?? "sin horario"}`,
    html: layout(
      [
        `<h2 style="margin:0 0 12px">${title}</h2>`,
        table([
          row("Horario", when ?? "Sin elegir, lo quiere acordar contigo"),
          row("Pagó", paid),
          row("Paquete", name),
          row("Nombre", customer.full_name),
          row("Email", customer.email),
          row("Empresa", customer.company ?? "—"),
        ]),
        paragraph(
          `Qué quiere construir:<br><span style="white-space:pre-wrap">${escapeHtml(booking.project_notes ?? "(no escribió nada)")}</span>`,
        ),
        paragraph(`${nextStep}Responde este correo para escribirle.`),
      ].join(""),
    ),
  });
}

/** Never throws: a failed email must not undo a paid booking. */
async function notify(bookingId: string, send: (details: LoadedBooking) => Promise<unknown>): Promise<void> {
  if (!isEmailConfigured()) {
    console.error(`Booking ${bookingId} was paid but RESEND_API_KEY is missing, so nobody was notified.`);
    return;
  }

  try {
    await send(await loadBooking(bookingId));
  } catch (error) {
    console.error("Failed to send the booking emails", error);
  }
}

export function sendBookingConfirmedEmails(bookingId: string, locale: Locale): Promise<void> {
  return notify(bookingId, (details) => Promise.all([sendToOwner(details), sendToClient(details, locale)]));
}

export function sendSlotConflictEmail(bookingId: string): Promise<void> {
  return notify(bookingId, (details) => sendToOwner(details, true));
}
