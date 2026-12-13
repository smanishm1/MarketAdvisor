import * as icons from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyFile, writeFile } from "node:fs/promises";

const names = "PanelsTopLeft WalletCards History Layers3 Activity SlidersHorizontal ChartNoAxesCombined X ChevronRight ChevronDown ChevronLeft RefreshCw CircleDollarSign Scale Landmark CalendarDays ArrowUpRight ArrowDownRight Settings2 Waypoints Clock3 Search CircleDot Info ChartPie BookOpen Menu Target ArrowLeftRight ShieldCheck ChartSpline Banknote Coins Globe CircleAlert BriefcaseBusiness TrendingUp ListOrdered".split(" ");
const symbols = names.map(name => {
  const markup = renderToStaticMarkup(createElement(icons[name], { "aria-hidden": true }));
  return `<symbol id="${name}" viewBox="0 0 24 24">${markup.slice(markup.indexOf(">") + 1, markup.lastIndexOf("</svg>"))}</symbol>`;
});
const publicDir = new URL("../public/", import.meta.url);
await writeFile(new URL("glyphs.svg", publicDir), `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>`);
await copyFile(new URL("../node_modules/lucide-react/LICENSE", import.meta.url), new URL("lucide-LICENSE.txt", publicDir));
