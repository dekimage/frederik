"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Pause, Play } from "lucide-react";
import { doc, getDoc } from "firebase/firestore";
import { useLanguage } from "@/contexts/LanguageContext";
import { db } from "@/firebase";
import { HERO_SLIDE_COUNT, HERO_SLIDE_INTERVAL_MS, heroSlideAt } from "@/lib/siteMedia";

export default function HomeHero() {
  const { t } = useLanguage();
  const [slides, setSlides] = useState(null);
  const [selected, setSelected] = useState(null);
  const [failed, setFailed] = useState([]);
  const [loaded, setLoaded] = useState([]);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [playOverride, setPlayOverride] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      getDoc(doc(db, "shopConfig", "homepage")),
      getDoc(doc(db, "images", "hero")),
    ]).then(([homepage, legacy]) => {
      if (!active) return;
      const configured = homepage.status === "fulfilled"
        ? homepage.value.data()?.heroSlides
        : null;
      const legacyUrl = legacy.status === "fulfilled" ? legacy.value.data()?.url : null;
      const urls = Array.from(
        { length: HERO_SLIDE_COUNT },
        (_, index) => heroSlideAt(configured, legacyUrl, index + 1)?.url,
      );
      setSlides([...new Set(urls.filter(Boolean))]);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  const available = (slides || []).filter((url) => !failed.includes(url));
  const current = available.includes(selected) ? selected : available[0];
  const playing = playOverride ?? !reducedMotion;
  const next = playing && available.length > 1
    ? available[(available.indexOf(current) + 1) % available.length]
    : null;
  const readyToRotate = next && loaded.includes(current) && loaded.includes(next);

  useEffect(() => {
    if (!readyToRotate) return;
    const timer = window.setTimeout(() => setSelected(next), HERO_SLIDE_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [current, next, readyToRotate]);

  return (
    <div className="relative h-[60vh] min-h-[400px] max-h-[600px] overflow-hidden">
      {slides === null && <div className="absolute inset-0 animate-pulse bg-gray-800" />}
      {[current, next].filter(Boolean).map((url) => (
        <Image
          key={url}
          src={url}
          unoptimized
          fill
          alt=""
          loading="eager"
          fetchPriority={url === current ? "high" : "low"}
          className={`object-cover ${url === current ? "" : "opacity-0"}`}
          onLoad={() => setLoaded((urls) => urls.includes(url) ? urls : [...urls, url])}
          onError={() => setFailed((urls) => [...urls, url])}
        />
      ))}
      <div className="absolute inset-0 flex items-center justify-center bg-black/40 px-4">
        <p className="max-w-4xl text-center font-ethnocentric text-lg tracking-wide text-white drop-shadow-lg sm:text-xl md:text-2xl">
          {t("Capturing moments, creating memories")}
        </p>
      </div>
      {available.length > 1 && (
        <div className="absolute inset-x-0 bottom-4 flex justify-center">
          <div className="flex items-center rounded-full bg-black/75 px-2">
            {available.map((url, index) => (
              <button
                key={url}
                type="button"
                aria-label={`${t("Show slide")} ${index + 1}`}
                aria-current={url === current ? "true" : undefined}
                onClick={() => setSelected(url)}
                className="flex h-11 w-9 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2"
              >
                <span className={`h-2.5 w-2.5 rounded-full border border-white ${url === current ? "bg-white" : ""}`} />
              </button>
            ))}
            <button
              type="button"
              aria-label={t(playing ? "Pause slideshow" : "Play slideshow")}
              onClick={() => setPlayOverride(!playing)}
              className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2"
            >
              {playing ? <Pause aria-hidden="true" size={16} /> : <Play aria-hidden="true" size={16} />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
