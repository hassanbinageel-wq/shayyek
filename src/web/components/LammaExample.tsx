import type { ReactNode } from "react";
import { LAMMA_BUTTON, LAMMA_PUBLIC_TEXT, LAMMA_TEXT, lammaProgress, withCode } from "../../shared/lamma";

function Comment({ name, children, reply }: { name: string; children: ReactNode; reply?: boolean }) {
  return (
    <div className={`flex items-start gap-2 ${reply ? "ps-7" : ""}`}>
      <span className="grad mt-0.5 size-6 shrink-0 rounded-full opacity-80" />
      <p className="min-w-0"><b className="text-[12.5px]"><bdi>{name}</bdi></b> {children}</p>
    </div>
  );
}

/** «لمّة» as the store's customer sees it, on one phone: the post, the comments, then the message. An example, always dark like Instagram. */
export function LammaExample() {
  return (
    <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-[32px] border-[7px] border-[#1e1b2e] bg-[#0b0b0f] text-white">
      <div className="flex items-center gap-2.5 border-b border-[#26262e] p-3.5 text-sm"><span className="grad size-7 rounded-full" /><b>متجر التجربة</b></div>
      <div className="flex flex-col gap-2.5 p-3.5 text-[13.5px] leading-relaxed">
        <div className="grid h-28 place-items-center rounded-2xl bg-gradient-to-br from-pink-200 to-violet-200 text-5xl" aria-hidden>💐</div>
        <p>إذا وصلنا 50 شخص، السعر ينزل من 150 إلى 99 🔥</p>
        <Comment name="noura_t">أنا معكم</Comment>
        <Comment name="fahad.x">معكم 🙋</Comment>
        <Comment name="متجر التجربة" reply>{lammaProgress(31, 50, LAMMA_PUBLIC_TEXT)}</Comment>
        <p className="border-t border-[#26262e] pt-2.5 text-center text-[13px] text-[#a3a2b1]">ولما يكتمل العدد يوصله في الخاص</p>
        <div className="max-w-[92%] self-start rounded-2xl rounded-es-md bg-[#26262e] px-3 py-2">
          <p className="whitespace-pre-line">{withCode(LAMMA_TEXT, "LAMMA99")}</p>
          <div className="mt-2 rounded-lg bg-[#3a3a45] py-1.5 text-center font-bold">{LAMMA_BUTTON}</div>
        </div>
      </div>
    </div>
  );
}
