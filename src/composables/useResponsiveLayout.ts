import { useMediaQuery } from "@vueuse/core";

export const useResponsiveLayout = () => {
  const isMobile = useMediaQuery("(max-width: 767px)");
  const isTablet = useMediaQuery("(min-width: 768px) and (max-width: 1279px)");
  const isDesktop = useMediaQuery("(min-width: 1280px)");
  const isCompact = useMediaQuery("(max-width: 1279px)");

  return {
    isMobile,
    isTablet,
    isDesktop,
    isCompact,
  };
};
