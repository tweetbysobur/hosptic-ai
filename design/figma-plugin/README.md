# Hosptic design system for Figma

A Figma plugin that builds the Hosptic design system in a file in one run: colour, radius and spacing
variables, text and shadow styles, a foundations page and a library of reusable components.
Every value comes from the product's code.

## Run it

You need the Figma desktop app.

1. Open the file: https://www.figma.com/design/7VMge1DLcTGJfs4SnN4QxT
2. Plugins, Development, Import plugin from manifest. Choose `manifest.json` in this folder.
3. Plugins, Development, Hosptic design system.

It adds three pages (Cover, Foundations, Components) and the `Hosptic / Tokens` variable collection.
Run it once per file. If the collection already exists, it stops and says so.

## What it creates

- **Variables:** 19 colours, 7 radii, 10 spacing steps in `Hosptic / Tokens`.
- **Text styles:** 13 Manrope styles, from Display 68 down to Caption 13.
- **Shadow styles:** Card, Window and Showcase.
- **Components (with variants and editable text):** Button, Input field, Quality tag, Nav link,
  Logo lockup, Step card, Stat card, Feature item, Red panel, Footer card, Sidebar item, Icon placeholder.

Components are bound to the variables, so changing a variable changes every component that uses it.

## Notes

- Manrope must be available in Figma. It is a Google font, so it is built in.
- The logo component loads the real logo from usehosptic.vercel.app. If the network is blocked it
  falls back to a brand coral block you can replace.
- To share the library with other files, publish it from the Assets panel. Publishing a team library
  needs a paid Figma plan.
