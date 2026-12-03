import { Animated, createAnimatedValue, Easing, effect, reduceMotion } from "nsh";

/** Motion tokens shared across the readtxt UI layer. */
export const MOTION = {
  /** Hover wash, color shifts (120 ms). */
  instantMs: 120,
  /** Press feedback, control state changes (180 ms). */
  fastMs: 180,
  /** Tab indicator travel, panel transitions (240 ms). */
  baseMs: 240,
  /** Popup enter scale duration (190 ms crisp single-overshoot BackOut). */
  popupMs: 190,
  /** Popup enter opacity fade duration (120 ms). */
  popupFadeMs: 120,
  /** Interactive press scale for standard buttons. */
  pressClass: "transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
  /** Interactive press scale for compact square icon buttons. */
  iconPressClass: "transition-all duration-150 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100",
  /** Fast hover wash transition for flat rows and tabs. */
  washClass: "transition-colors duration-120 motion-reduce:transition-none",
} as const;

/**
 * In-place iOS-style single-overshoot pop (`scale`: 0.6 -> ~1.07 -> 1.0, zero second bounce)
 * paired with snappy nonlinear opacity fade (`0 -> 1` / alpha `0..255`).
 */
export function createPopupMotion(open: () => boolean) {
  const scale = createAnimatedValue(0.6);
  const opacity = createAnimatedValue(0);
  let wasOpen = false;
  let activeAnim: ReturnType<typeof Animated.parallel> | null = null;

  effect(() => {
    const isOpen = open();
    if (isOpen && !wasOpen) {
      wasOpen = true;
      activeAnim?.stop();
      if (reduceMotion()) {
        scale.set(1);
        opacity.set(1);
        return;
      }
      scale.set(0.6);
      opacity.set(0);
      activeAnim = Animated.parallel([
        Animated.timing(scale, {
          toValue: 1,
          duration: MOTION.popupMs,
          easing: Easing.out(Easing.back(2.35)),
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: MOTION.popupFadeMs,
          easing: Easing.out(Easing.quad),
        }),
      ]);
      activeAnim.start();
    } else if (!isOpen && wasOpen) {
      wasOpen = false;
      activeAnim?.stop();
      scale.set(0.6);
      opacity.set(0);
    }
  });

  return {
    scale,
    opacity,
    style: {
      scale,
      opacity,
      transformOrigin: "center" as const,
    },
    backdropStyle: {
      opacity,
    },
  };
}
