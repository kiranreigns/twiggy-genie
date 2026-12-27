import { Logo } from "./Logo";
import { Thali, type Bowl } from "./Thali";

/** Two-part page: the turmeric table with a live plate, and the form or content beside it. */
export function TableShell({ bowls, title, note, delay, children }: { bowls: Bowl[]; title: React.ReactNode; note: React.ReactNode; delay?: number; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <section className="flex flex-col gap-4 overflow-hidden bg-haldi px-6 py-6 sm:px-10 lg:sticky lg:top-0 lg:h-dvh lg:justify-between lg:py-10">
        <p className="display flex items-center gap-3 text-xl"><Logo className="h-14" />Twiggy Genie</p>
        <Thali bowls={bowls} delay={delay} className="mx-auto w-full max-w-[210px] sm:max-w-[280px] lg:min-h-0 lg:max-w-[540px] lg:flex-1" />
        <div>
          <h1 className="display max-w-[16ch] text-3xl sm:text-4xl xl:text-5xl">{title}</h1>
          <p className="mt-3 max-w-[46ch] lg:min-h-[3em]" aria-live="polite">{note}</p>
        </div>
      </section>
      <section className="flex justify-center px-6 py-10 sm:px-10 lg:items-center">{children}</section>
    </main>
  );
}
