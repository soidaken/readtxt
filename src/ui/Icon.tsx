import { Image, token, type Tokens } from "nsh";
import type { ImageAsset } from "nsh";

import bookOpenIcon from "../../assets/icons/book-open.svg";
import chevronDownIcon from "../../assets/icons/chevron-down.svg";
import chevronRightIcon from "../../assets/icons/chevron-right.svg";
import chevronUpIcon from "../../assets/icons/chevron-up.svg";
import closeIcon from "../../assets/icons/close.svg";
import fileCodeIcon from "../../assets/icons/file-code.svg";
import fileTextIcon from "../../assets/icons/file-text.svg";
import moonIcon from "../../assets/icons/moon.svg";
import plusIcon from "../../assets/icons/plus.svg";
import scrollTextIcon from "../../assets/icons/scroll-text.svg";
import searchIcon from "../../assets/icons/search.svg";
import settingsIcon from "../../assets/icons/settings.svg";
import sunIcon from "../../assets/icons/sun.svg";

const ICONS = {
  plus: plusIcon,
  close: closeIcon,
  sun: sunIcon,
  moon: moonIcon,
  fileText: fileTextIcon,
  fileCode: fileCodeIcon,
  bookOpen: bookOpenIcon,
  scrollText: scrollTextIcon,
  search: searchIcon,
  settings: settingsIcon,
  chevronUp: chevronUpIcon,
  chevronDown: chevronDownIcon,
  chevronRight: chevronRightIcon,
} satisfies Record<string, ImageAsset>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  tone?: keyof Tokens;
  class?: string;
}

/** SVG icon rendered via NSH Image with semantic theme tinting. */
export function Icon(props: IconProps) {
  const size = () => props.size ?? 14;
  const tone = () => props.tone ?? "foreground";
  return (
    <Image
      src={ICONS[props.name]}
      class={props.class}
      accessibilityElementsHidden
      style={{
        width: size(),
        height: size(),
        tintColor: String(token(tone())),
      }}
    />
  );
}
