import Link from "next/link";

/** Links between the site's pages; sits in the header next to the brand. */
export default function SiteNav() {
  return (
    <nav className="nav" aria-label="Pages">
      <Link href="/">Dashboard</Link>
      <Link href="/crafts">Crafts</Link>
    </nav>
  );
}
