"use client";
import siteMetadata from "@/data/siteMetadata";
import Link from "./Link";
import Footer from "./Footer";
import SideNav from "./SideNav";

import Image from "./Image";
import ProfileMenu from "./ProfileMenu";
import AnnouncementBar from "./AnnouncementBar";
import { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { START_LEARNING_LINKS, COMMUNITY_LINKS } from "@/data/headerNavLinks";

const SUBSCRIBE_URL = "https://blog.codewithahsan.dev/#/portal/signup";

/**
 * Presenter decks (/events/<event>/<year>/host and anything under it) are
 * projected full-bleed. The site header is sticky and 84px tall, so leaving it
 * in would push every 100vh slide down by that much, cut the same amount off
 * the bottom, and sit underneath the fixed slide indicator.
 */
const isPresenterDeck = (pathname: string | null) => /\/host(\/|$)/.test(pathname ?? "");
const isKitRoute = (pathname: string | null) => pathname?.startsWith("/kits") ?? false;
const isKitLandingRoute = (pathname: string | null) => /^\/kits\/[^/]+\/?$/.test(pathname ?? "");

const LayoutWrapper = ({ children }: { children: ReactNode }) => {
  const pathname = usePathname();
  const isKitPage = isKitRoute(pathname);
  const hasKitStickyBar = isKitLandingRoute(pathname);

  if (isPresenterDeck(pathname)) {
    return <>{children}</>;
  }

  return (
    <div
      className={`flex flex-col min-h-screen ${
        isKitPage ? "bg-[#0b0d12] [&>footer]:mt-0" : ""
      } ${hasKitStickyBar ? "max-md:[&>footer]:pb-28" : ""}`.trim()}
    >
      {!isKitPage && <AnnouncementBar />}
      <header className="navbar bg-base-100 px-4 sm:px-8 md:px-12 lg:px-16 z-50 sticky top-0">
        <div className="navbar-start gap-2">
          <Link
            href="/"
            aria-label="Code with Ahsan"
            className="btn btn-link normal-case text-xl h-auto min-h-0 py-2 no-underline hover:no-underline"
          >
            <div className="flex items-center gap-2">
              <Image
                src={siteMetadata.siteLogo}
                alt="site logo"
                width={50}
                height={50}
                style={{ objectFit: "cover" }}
              />
              <span className="hidden sm:inline font-bold text-base-content no-underline">
                {/* Wordmark: "with" picks up the purple from the logo gradient */}
                Code <span className="text-[#BE8EE8]">with</span> Ahsan
              </span>
            </div>
          </Link>
          {[
            { label: "Start learning", links: START_LEARNING_LINKS },
            { label: "Community Engagements", links: COMMUNITY_LINKS },
          ].map((group) => (
            <div key={group.label} className="dropdown dropdown-hover hidden md:inline-block">
              <div tabIndex={0} role="button" className="btn btn-ghost btn-sm">
                {group.label}
              </div>
              <ul
                tabIndex={0}
                className="menu dropdown-content bg-base-200 rounded-box z-50 w-52 p-2 shadow"
              >
                {group.links.map((l) => {
                  const closeDropdown = () =>
                    (document.activeElement as HTMLElement | null)?.blur();
                  return (
                    <li key={l.href}>
                      {l.external ? (
                        <a
                          href={l.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={closeDropdown}
                        >
                          {l.title}
                        </a>
                      ) : (
                        <Link href={l.href} className="no-underline" onClick={closeDropdown}>
                          {l.title}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <div className="navbar-end gap-1 sm:gap-2">
          <Link
            href="/consulting"
            className="btn btn-outline btn-sm border-primary bg-primary/15 text-[var(--color-primary-bright)] hover:bg-primary hover:text-primary-content font-bold hidden md:inline-flex"
          >
            1:1 Advisory
          </Link>
          <Link
            href="/about"
            className="btn btn-outline btn-sm border-base-content/30 bg-base-200/70 text-base-content hover:bg-base-content hover:text-base-100 hidden md:inline-flex"
          >
            About
          </Link>
          <Link
            href="/sponsors"
            className="btn btn-outline btn-sm text-shadow-accent-content border-accent hover:bg-accent hover:text-accent-content hidden md:inline-flex"
          >
            Sponsorships
          </Link>
          <a
            href={SUBSCRIBE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline btn-sm text-shadow-primary-content border-primary hover:bg-primary hover:text-primary-content hidden md:inline-flex"
          >
            Subscribe
          </a>
          <ProfileMenu />
          <SideNav />
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
};

export default LayoutWrapper;
