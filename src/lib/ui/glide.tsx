import { ViewTransition, type ReactNode } from "react";

/**
 * Something that is on two screens, such as a row's name and the title it opens
 * (D-072): tapping slides it to its new place. Give both the same `name`, and use
 * a name once per screen, because two with the same name cannot both move.
 */
export function Glide({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ViewTransition name={name} share="glide" default="none">
      <span className="inline-block">{children}</span>
    </ViewTransition>
  );
}

const slug = (words: string) =>
  words
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The name a screen's title and the link that opens it share, because the words are the same. */
export const titleGlide = (title: string) => `title-${slug(title)}`;

/** The name of the line under the chosen tab, by what the row of tabs is called. */
export const tabGlide = (label: string) => `tab-${slug(label)}`;
