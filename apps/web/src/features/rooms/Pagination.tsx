import Link from "next/link";
import { buttonClass } from "@/components/ui/buttonClass";

/** Previous / next links for a paged list (?page=N). Nothing when there's one page. */
export function Pagination({ basePath, page, totalPages }: { basePath: string; page: number; totalPages: number }) {
  if (totalPages <= 1) return null;

  return (
    <nav aria-label="Pages" className="mt-8 flex items-center justify-between gap-4">
      {page > 1 ? (
        <Link href={`${basePath}?page=${page - 1}`} className={buttonClass("secondary")}>
          Previous
        </Link>
      ) : (
        <span />
      )}
      <p className="text-sm text-muted">
        Page {page} of {totalPages}
      </p>
      {page < totalPages ? (
        <Link href={`${basePath}?page=${page + 1}`} className={buttonClass("secondary")}>
          Next
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
