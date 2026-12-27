import { saveFile } from "./save";

/**
 * A report page (a full HTML document, A4 width) saved as a PDF file: drawn off screen by the browser itself, so
 * Arabic text joins correctly, then cut into A4 pages between rows (a table's header repeats on the next page).
 * The PDF tools load only when a download button is pressed.
 */
export async function downloadHtmlPdf(html: string, filename: string): Promise<void> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import("jspdf"), import("html2canvas")]);
  // The page is drawn by the browser itself (SVG foreignObject) so Arabic words join and space correctly. That
  // drawing cannot load web fonts, so the file uses the system font — and the page is measured in the same font,
  // so the page breaks fall exactly between rows.
  const W = 794; // A4 width in CSS pixels at 96 dpi
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-${W * 3}px;top:0;width:${W}px;height:1123px;border:0;visibility:hidden`;
  document.body.appendChild(frame);
  try {
    await new Promise<void>((res) => {
      frame.onload = () => res();
      frame.srcdoc = html.replace("<body>", `<body style="width:${W}px;padding:34px 30px;background:#fff">`);
    });
    const doc = frame.contentDocument!;
    await doc.fonts.ready;
    // Where a page may end: before a section, a summary box, or a table row (never inside one). A page that
    // starts inside a table repeats that table's header row.
    const top = (el: Element) => el.getBoundingClientRect().top;
    const cuts = new Map<number, { headTop: number; headH: number } | null>();
    doc.querySelectorAll("section, h2, .kpis, .box, body > p").forEach((el) => cuts.set(Math.floor(top(el)), null));
    doc.querySelectorAll("table").forEach((t) => {
      const head = t.querySelector("thead");
      const hr = head?.getBoundingClientRect();
      t.querySelectorAll("tbody tr").forEach((tr, i) => {
        if (i > 0) cuts.set(Math.floor(top(tr)), hr ? { headTop: hr.top, headH: hr.height } : null);
      });
    });
    const totalH = Math.ceil(doc.body.scrollHeight);
    const canvas = await html2canvas(doc.body, { scale: 2, backgroundColor: "#ffffff", width: W, windowWidth: W, height: totalH, windowHeight: totalH, logging: false, foreignObjectRendering: true });
    const S = canvas.width / W; // canvas pixels per CSS pixel
    const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const k = pageW / W; // PDF points per CSS pixel
    const margin = 26; // pt, top and bottom of every page after the first
    const points = [...cuts.keys()].sort((x, y) => x - y);
    let start = 0;
    for (let page = 0; start < totalH - 2; page++) {
      const head = page > 0 ? cuts.get(start) ?? null : null;
      const room = (pageH - (page ? margin * 2 : margin)) / k - (head ? head.headH : 0);
      const limit = start + room;
      const end = totalH <= limit ? totalH : points.filter((y) => y > start + 40 && y <= limit).pop() ?? Math.floor(limit);
      const part = document.createElement("canvas");
      const headPx = head ? Math.round(head.headH * S) : 0;
      part.width = canvas.width;
      part.height = headPx + Math.round((end - start) * S);
      const ctx = part.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, part.width, part.height);
      if (head) ctx.drawImage(canvas, 0, Math.round(head.headTop * S), canvas.width, headPx, 0, 0, canvas.width, headPx);
      ctx.drawImage(canvas, 0, Math.round(start * S), canvas.width, part.height - headPx, 0, headPx, canvas.width, part.height - headPx);
      if (page) pdf.addPage();
      pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", 0, page ? margin : 0, pageW, part.height / S * k);
      pdf.setFontSize(8);
      pdf.setTextColor(150);
      pdf.text(`${page + 1}`, pageW / 2, pageH - 10, { align: "center" });
      start = end;
    }
    // Saved the same way on the site and in the app (the app has no browser download).
    await saveFile(pdf.output("blob"), filename);
  } finally {
    frame.remove();
  }
}
