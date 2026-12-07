import { memberPhotoSrc } from "@/lib/photoProtection";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AnimatePresence, motion } from "framer-motion";
import { Star, Camera, Calendar, ImageOff } from "lucide-react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";

interface POTD {
  id: string;
  image_url: string;
  thumbnail_url: string | null;
  title: string;
  photographer_name: string | null;
  description: string | null;
  featured_date: string;
}

const CYCLE_MS = 5000; // 5 seconds per photo

export default function PhotoOfTheDay() {
  const [current, setCurrent] = useState(0);

  const { data: photos = [], isLoading: loading } = useQuery({
    queryKey: ["photo-of-the-day"],
    queryFn: async () => {
      const { data } = await supabase
        .from("photo_of_the_day")
        .select("id, image_url, thumbnail_url, title, photographer_name, description, featured_date")
        .eq("is_active", true)
        .order("featured_date", { ascending: false })
        .limit(20);
      return (data as POTD[]) || [];
    },
    staleTime: 5 * 60_000,
  });

  /* Auto-cycle through photos.
   * P10: a carousel advancing in a tab nobody is looking at is pure waste —
   * re-renders, image decodes and battery for frames that are never painted.
   * It stops on hide and resumes on show, where the member is. */
  useVisibilityInterval(
    () => setCurrent((prev) => (prev + 1) % photos.length),
    photos.length > 1 ? CYCLE_MS : null,
  );

  // Loading skeleton
  if (loading) {
    return (
      <div className="flex flex-col animate-pulse">
        <div className="flex items-center gap-3 mb-4">
          <div className="h-4 w-4 rounded bg-muted" />
          <div className="h-3 w-32 rounded bg-muted" />
        </div>
        <div className="aspect-square bg-muted rounded-md mb-4" />
      </div>
    );
  }

  // Empty state fallback
  if (photos.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 1 }}
        className="flex flex-col"
      >
        <div className="flex items-center gap-3 mb-4">
          <Star className="h-4 w-4 text-primary fill-primary" />
          <span className="text-[10px] text-primary">
            The Curated Wall
          </span>
        </div>
        <div className="aspect-square bg-muted/30 rounded-md mb-4 flex flex-col items-center justify-center border border-border/50">
          <ImageOff className="h-10 w-10 text-muted-foreground/30 mb-3" />
          <span className="text-xs text-muted-foreground/50">
            Coming Soon
          </span>
        </div>
      </motion.div>
    );
  }

  const potd = photos[current];

  /**
   * The full-resolution photograph is the base for the Curated Wall, NOT the
   * 600px thumbnail that used to be preferred here — that thumbnail is what
   * made this square soft (see the note on the <img> below). The thumbnail is
   * kept only as a last resort for a record that has no original at all, where
   * a soft picture still beats an empty square.
   */
  const base = memberPhotoSrc(potd.image_url, 1080) || potd.thumbnail_url || "";

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={{ duration: 1 }}
      className="flex flex-col"
    >
      {/* Label */}
      <div className="flex items-center gap-3 mb-4">
        <Star className="h-4 w-4 text-primary fill-primary" />
        <span className="text-[10px] text-primary">
          The Curated Wall
        </span>
      </div>

      {/*
        The ORIGINAL is the base, deliberately — not `thumbnail_url || image_url`
        as before. The 600px thumbnail is what made this soft; it stays unused
        here. If a record somehow has no original, the thumbnail is still better
        than a blank square.
      */}
      {/* Image with fade transition */}
      <div className="group relative overflow-hidden rounded-md aspect-square bg-muted mb-4 cursor-pointer">
        <AnimatePresence mode="wait">
          {/*
            THE CURATED WALL WAS EXTREMELY SOFT, AND THE STORED THUMBNAIL WAS WHY.
            Owner, 2026-08-10: "Curated Wall Image Softness extreme."

            Measured on the live home page:
              slot        663 x 663 css px at dpr 1.25 -> 828 real pixels needed,
                          and the box is `aspect-square object-cover`
              served      the 600 x 338 thumbnail
              original    2560 x 1440, sitting unused beside it

            A 600x338 LANDSCAPE inside a SQUARE cover box is scaled until its
            SHORT side fills the slot: 828/338 = 2.45x. So ~338 real pixels were
            stretched across 828 — which is why this looked far worse than the
            "600 into 828" the numbers first suggested.

            ── WHY THIS IS THE PLAIN ORIGINAL AND NOT A RESIZED COPY ──

            The first attempt put a /cdn-cgi/image/ `srcset` here. Every URL was
            correct — measured 81-272ms each, straight from this page — and the
            square STILL rendered empty, with `complete === false` for over a
            minute and no error event at all.

            The cause is this component, not the CDN: it cycles to the next
            photograph every CYCLE_MS (5s) and `key={potd.id}` unmounts the
            <img> when it does. A size Cloudflare has never generated before
            takes long enough on its first request that the element is destroyed
            before the load finishes — and then the next photo starts the same
            race. Nothing ever completes, so nothing is ever cached, so it never
            recovers. `onError` cannot save it either: a stalled request fires no
            event, which is also why the fallback in lib/cdnImage.ts did not
            trigger.

            The ORIGINAL is already warm on the CDN — measured 81ms — so it wins
            the 5-second race every time. It is heavier (535 KB against ~40 KB
            for a 900px copy) and that is a real cost, accepted deliberately:
            a sharp photograph that arrives beats a light one that never does.

            To take the bandwidth win later, the derivatives must be warmed
            BEFORE they are put in front of a 5-second carousel, or the carousel
            must hold each photo until its image has decoded. Do not simply put
            the srcset back.
          */}
          <motion.img
            key={potd.id}
            src={base}
            alt={potd.title}
            className="absolute inset-0 w-full h-full object-cover"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2, ease: "easeInOut" }}
            loading="lazy"
            decoding="async"
          />
        </AnimatePresence>

        {/* Dark overlay on hover */}
        <div className="absolute inset-0 bg-background/0 group-hover:bg-background/70 transition-all duration-500 z-10" />

        {/* Content that slides up on hover */}
        <div className="absolute inset-0 flex flex-col justify-end p-5 translate-y-full group-hover:translate-y-0 transition-transform duration-500 ease-out z-20">
          <h3 className="text-xl md:text-2xl font-light tracking-tight text-foreground mb-2">
            {potd.title}
          </h3>
          <div className="w-10 h-px bg-primary mb-3" />
          {potd.photographer_name && (
            <div className="flex items-center gap-2 mb-2">
              <Camera className="h-3.5 w-3.5 text-primary" />
              <span className="text-sm text-muted-foreground">
                {potd.photographer_name}
              </span>
            </div>
          )}
          {potd.description && (
            <p className="text-xs text-muted-foreground/80 leading-relaxed line-clamp-2">
              {potd.description}
            </p>
          )}
        </div>

        {/* Date badge - always visible */}
        <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-background/80 backdrop-blur-sm rounded-full px-3 py-1.5 z-20">
          <Calendar className="h-3 w-3 text-primary" />
          <span className="text-[11px] text-foreground">
            {new Date(potd.featured_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </span>
        </div>

        {/* Photo counter */}
        {photos.length > 1 && (
          <div className="absolute bottom-3 right-3 flex items-center gap-1.5 bg-background/80 backdrop-blur-sm rounded-full px-3 py-1.5 z-20">
            <span className="text-[11px] text-foreground">
              {current + 1} / {photos.length}
            </span>
          </div>
        )}

        {/* Dot indicators */}
        {photos.length > 1 && photos.length <= 10 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5 z-20">
            {photos.map((_, i) => (
              <button
                key={i}
                onClick={() => setCurrent(i)}
                className={`w-1.5 h-1.5 rounded-full transition-all duration-500 ${
                  i === current ? "bg-primary scale-125" : "bg-foreground/30"
                }`}
              />
            ))}
          </div>
        )}

        {/* Bottom gradient - hidden on hover */}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-background/40 to-transparent group-hover:opacity-0 transition-opacity duration-500 z-10" />
      </div>
    </motion.div>
  );
}
