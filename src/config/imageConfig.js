/**
 * Central configuration for the source image and particle reconstruction parameters.
 * Replace `src` with any local asset path (in /public) or imported image to change the artwork.
 */
export const IMAGE_CONFIG = {
  // Primary HD image placed in /public
  src: '/saumya-hd.jpg',
  // Fallback if primary is unavailable
  fallbackSrc: '/saumya.jpg',
  // Target fragment count on desktop/high-end devices
  desktopFragmentTarget: 10000,
  // Scaled fragment count for mobile / lower-powered devices
  mobileFragmentTarget: 5500,
  // Total reconstruction timeline duration in seconds
  reconstructionDuration: 5.2,
};

/**
 * Dynamically determines optimal fragment count based on device capabilities and viewport.
 */
export function getAdaptiveFragmentTarget() {
  if (typeof window === 'undefined') return IMAGE_CONFIG.desktopFragmentTarget;

  const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  ) || window.innerWidth < 768;

  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;

  if (isMobile || cores <= 2 || memory <= 2) {
    return IMAGE_CONFIG.mobileFragmentTarget;
  }
  if (cores <= 4 && window.innerWidth < 1200) {
    return 7500;
  }
  return IMAGE_CONFIG.desktopFragmentTarget;
}
