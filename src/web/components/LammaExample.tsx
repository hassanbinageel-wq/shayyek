import type { ReactNode } from "react";
import { RACE_BUTTON, RACE_TEXT, raceAnnounce, raceMessage } from "../../shared/race";
import { LAMMA_BUTTON, LAMMA_PUBLIC_TEXT, LAMMA_TEXT, lammaProgress, withCode } from "../../shared/lamma";

function Comment({ name, children, reply }: { name: string; children: ReactNode; reply?: boolean }) {
  return (
    <div className={`flex items-start gap-2 ${reply ? "ps-7" : ""}`}>
      <span className="grad mt-0.5 size-6 shrink-0 rounded-full opacity-80" />
      <p className="min-w-0"><b className="text-[12.5px]"><bdi>{name}</bdi></b> {children}</p>
    </div>
  );
}

/** The feature as the store's customer sees it, on one phone: the post, the comments, then the message. An example, always dark like Instagram. */
function ExamplePhone({ art, caption, comments, note, dm, button }: { art: string; caption: string; comments: ReactNode; note: string; dm: string; button: string }) {
  return (
    <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-[32px] border-[7px] border-[#1e1b2e] bg-[#0b0b0f] text-white">
      <div className="flex items-center gap-2.5 border-b border-[#26262e] p-3.5 text-sm"><span className="grad size-7 rounded-full" /><b>متجر التجربة</b></div>
      <div className="flex flex-col gap-2.5 p-3.5 text-[13.5px] leading-relaxed">
        <div className="grid h-28 place-items-center rounded-2xl bg-gradient-to-br from-pink-200 to-violet-200 text-5xl" aria-hidden>{art}</div>
        <p>{caption}</p>
        {comments}
        <p className="border-t border-[#26262e] pt-2.5 text-center text-[13px] text-[#a3a2b1]">{note}</p>
        <div className="max-w-[92%] self-start rounded-2xl rounded-es-md bg-[#26262e] px-3 py-2">
          <p className="whitespace-pre-line">{dm}</p>
          <div className="mt-2 rounded-lg bg-[#3a3a45] py-1.5 text-center font-bold">{button}</div>
        </div>
      </div>
    </div>
  );
}

export function LammaExample() {
  return (
    <ExamplePhone
      art="💐"
      caption="إذا وصلنا 50 شخص، السعر ينزل من 150 إلى 99 🔥"
      comments={<>
        <Comment name="noura_t">أنا معكم</Comment>
        <Comment name="fahad.x">معكم 🙋</Comment>
        <Comment name="متجر التجربة" reply>{lammaProgress(31, 50, LAMMA_PUBLIC_TEXT)}</Comment>
      </>}
      note="ولما يكتمل العدد يوصله في الخاص"
      dm={withCode(LAMMA_TEXT, "LAMMA99")}
      button={LAMMA_BUTTON}
    />
  );
}

const TIERS = [{ count: 10, prize: "خصم 30%", code: "FAST30" }, { count: 40, prize: "توصيل مجاني" }];
export function RaceExample() {
  return (
    <ExamplePhone
      art="🎁"
      caption="أول 10 يعلّقون لهم خصم 30%، وبعدهم 40 شخص توصيل مجاني ⚡"
      comments={<>
        <Comment name="noura_t">أنا الأولى 😍</Comment>
        <Comment name="fahad.x">تم</Comment>
        <Comment name="متجر التجربة" reply>{raceAnnounce(TIERS, 10)}</Comment>
      </>}
      note="وكل فايز توصله جائزته في الخاص على طول"
      dm={raceMessage({ final_text: RACE_TEXT, race_tiers: TIERS }, 3)}
      button={RACE_BUTTON}
    />
  );
}
