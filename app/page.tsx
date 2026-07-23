"use client";

import dynamic from "next/dynamic";

const Game = dynamic(() => import("@/components/Game"), {
  ssr: false,
  loading: () => (
    <main className="loading-screen">
      <div className="brand-mark" aria-hidden="true">
        <span />
      </div>
      <p>Loading the world…</p>
    </main>
  )
});

export default function Home() {
  return <Game />;
}
