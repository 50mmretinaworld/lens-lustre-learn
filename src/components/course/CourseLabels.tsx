/** The labels of a course ("Few Seats Left"), in the colours the admin gave them (Admin → Courses → Change the labels). */
import type { CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { courseLabels } from "@/lib/courses/api";
import { cn } from "@/lib/utils";
import "@/styles/course-page.css";

const OTHER = "#64748b";
export const LABELS_KEY = ["course-labels"];
export const useCourseLabels = () => useQuery({ queryKey: LABELS_KEY, queryFn: courseLabels, staleTime: 5 * 60_000 });

export default function CourseLabels({ names, className, children }: { names: string[]; className?: string; children?: React.ReactNode }) {
  const { data = [] } = useCourseLabels();
  if (!names.length && !children) return null;
  return (
    <span className={cn("flex flex-wrap gap-1.5", className)}>
      {children}
      {names.map((n) => <span key={n} className="crs-lab" style={{ "--c": data.find((l) => l.name === n)?.colour ?? OTHER } as CSSProperties}>{n}</span>)}
    </span>
  );
}
