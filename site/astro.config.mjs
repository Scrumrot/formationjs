// The documentation site. Starlight draws the pages from the Markdown under
// src/content/docs, and React is here for one thing: the forms formation
// generated, which run in the page (src/components/LiveForm.tsx).
import react from "@astrojs/react";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  // GitHub Pages serves a project's site under the repository's name, so
  // every link the build writes has to start there.
  site: "https://scrumrot.github.io",
  base: "/formationjs",
  integrations: [
    starlight({
      title: "formationjs",
      // The mark: four beds widening downward, three in basalt and the deepest in
      // ochre, the colours docs/brand.md and theme.css name. The title stays
      // beside it, drawn as the wordmark by src/components/SiteTitle.astro.
      logo: { light: "./src/assets/mark.svg", dark: "./src/assets/mark-dark.svg" },
      description:
        "From a schema to typed forms, a server, and a whole project with its container, its cluster files and its Terraform.",
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/Scrumrot/formationjs" },
      ],
      // The look (src/styles/theme.css says what it is and why), and the two
      // faces it is set in, which are served from the site itself: a reader's
      // browser asks nobody else for anything.
      customCss: [
        "@fontsource-variable/bricolage-grotesque/standard.css",
        "@fontsource/ibm-plex-mono/400.css",
        "@fontsource/ibm-plex-mono/600.css",
        "./src/styles/theme.css",
      ],
      // The home page opens on a cross-section in place of Starlight's hero,
      // and the header's title is the wordmark docs/brand.md describes.
      components: {
        Hero: "./src/components/Hero.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
      },
      editLink: { baseUrl: "https://github.com/Scrumrot/formationjs/edit/main/site/" },
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "What formation is", slug: "index" },
            { label: "Getting started", slug: "getting-started" },
            { label: "See it work", slug: "see-it-work" },
            { label: "It configures itself", slug: "configures-itself" },
          ],
        },
        // Every page in the folder, in the order each page's own `sidebar.order` gives.
        { label: "Guides", items: [{ autogenerate: { directory: "guides" } }] },
        { label: "Reference", items: [{ autogenerate: { directory: "reference" } }] },
      ],
    }),
    react(),
  ],
});
