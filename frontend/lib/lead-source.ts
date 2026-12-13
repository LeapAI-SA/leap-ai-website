/** Remembers where a visitor came from (this browser tab only) so it can be saved with their lead. */
const KEY = "leap-lead-source"

type LeadSource = {
  utmSource: string
  utmMedium: string
  utmCampaign: string
  referrer: string
  landingPage: string
}

/** Click ids that ad platforms add even when the link has no utm tags. */
const CLICK_IDS: [param: string, source: string, medium: string][] = [
  ["gclid", "google", "cpc"],
  ["fbclid", "facebook", ""],
  ["ttclid", "tiktok", ""],
  ["ScCid", "snapchat", ""],
]

/** Keeps the first visit's source, unless the visitor arrives again through a tagged link. */
export function captureLeadSource() {
  try {
    const params = new URLSearchParams(window.location.search)
    const click = CLICK_IDS.find(([param]) => params.has(param))
    const utmSource = params.get("utm_source") || click?.[1] || ""
    if (!utmSource && sessionStorage.getItem(KEY)) return

    const referrer = document.referrer ? new URL(document.referrer).hostname : ""
    const source: LeadSource = {
      utmSource,
      utmMedium: params.get("utm_medium") || click?.[2] || "",
      utmCampaign: params.get("utm_campaign") || "",
      referrer: referrer === window.location.hostname ? "" : referrer.replace(/^www\./, ""),
      landingPage: window.location.pathname,
    }
    sessionStorage.setItem(KEY, JSON.stringify(source))
  } catch {
    /* storage blocked: the lead is still sent, just without a source */
  }
}

export function getLeadSource(): LeadSource | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null") ?? undefined
  } catch {
    return undefined
  }
}
