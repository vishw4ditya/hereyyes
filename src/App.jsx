import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import ParticleReconstruction from './components/ParticleReconstruction';
import { IMAGE_CONFIG } from './config/imageConfig';

function getInitialImageSrc() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const custom = params.get('img');
    if (custom) return custom;
  }
  return IMAGE_CONFIG.src;
}

export default function App() {
  const [imageSrc, setImageSrc] = useState(getInitialImageSrc);
  const [phase, setPhase] = useState('shattered'); // 'shattered' | 'reconstructing' | 'reconstructed'
  const [isImageReady, setIsImageReady] = useState(false);

  const buttonRef = useRef(null);
  const finalImageRef = useRef(null);
  const flashOverlayRef = useRef(null);

  const handleImageLoaded = useCallback(() => {
    setIsImageReady(true);
  }, []);

  const handleTrigger = useCallback(() => {
    if (phase !== 'shattered' || !isImageReady) return;

    if (buttonRef.current) {
      gsap.to(buttonRef.current, {
        opacity: 0,
        scale: 0.94,
        filter: 'blur(8px)',
        duration: 0.9,
        ease: 'power2.inOut',
      });
    }

    setPhase('reconstructing');
  }, [phase, isImageReady]);

  const handleReconstructionComplete = useCallback(() => {
    // Subtle convergence light bloom
    if (flashOverlayRef.current) {
      gsap.fromTo(
        flashOverlayRef.current,
        { opacity: 0 },
        {
          opacity: 0.28,
          duration: 0.35,
          ease: 'power2.out',
          yoyo: true,
          repeat: 1,
        }
      );
    }

    setPhase('reconstructed');
  }, []);

  // Seamless cinematic reveal of the final HD image
  useEffect(() => {
    if (phase !== 'reconstructed' || !finalImageRef.current) return;

    gsap.fromTo(
      finalImageRef.current,
      { opacity: 0 },
      {
        opacity: 1,
        duration: 1.0,
        ease: 'power2.out',
      }
    );
  }, [phase]);

  // Invisible drag-and-drop support to test custom images without adding any UI
  useEffect(() => {
    const onDragOver = (e) => {
      e.preventDefault();
    };
    const onDrop = (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file || !file.type.startsWith('image/')) return;
      const objectUrl = URL.createObjectURL(file);
      setIsImageReady(false);
      setPhase('shattered');
      setImageSrc(objectUrl);
      if (buttonRef.current) {
        gsap.set(buttonRef.current, { opacity: 1, scale: 1, filter: 'blur(0px)' });
      }
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  return (
    <main className="relative w-full h-[100dvh] overflow-hidden bg-[#020203]">
      {/* Deep atmospheric vignette */}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.03) 0%, rgba(2,2,3,0.65) 58%, rgba(0,0,0,0.96) 100%)',
        }}
      />

      {/* WebGL 10,000-fragment particle reconstruction */}
      <div
        className="fixed inset-0 transition-opacity duration-1000"
        style={{ opacity: phase === 'reconstructed' ? 0 : 1 }}
      >
        <ParticleReconstruction
          imageSrc={imageSrc}
          phase={phase}
          onImageLoaded={handleImageLoaded}
          onReconstructionComplete={handleReconstructionComplete}
        />
      </div>

      {/* Subtle convergence light flash */}
      <div
        ref={flashOverlayRef}
        className="pointer-events-none fixed inset-0 opacity-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,250,242,0.85) 0%, rgba(255,255,255,0.18) 42%, rgba(0,0,0,0) 75%)',
        }}
      />

      {/* STATE 2 — RECONSTRUCTED: Full-screen aspect-preserved HD image with subtle zoom */}
      {phase === 'reconstructed' && (
        <div
          ref={finalImageRef}
          className="fixed inset-0 flex items-center justify-center opacity-0 pointer-events-none"
        >
          <img
            src={imageSrc}
            alt=""
            className="w-full h-full object-contain animate-subtle-zoom will-change-transform"
            draggable={false}
          />
        </div>
      )}

      {/* STATE 1 — SHATTERED: Single centered button */}
      {phase !== 'reconstructed' && (
        <div className="fixed inset-0 flex items-center justify-center pointer-events-none">
          <button
            ref={buttonRef}
            type="button"
            onClick={handleTrigger}
            disabled={phase !== 'shattered' || !isImageReady}
            style={{ fontFamily: "'Cormorant Garamond', Georgia, serif" }}
            className={`
              pointer-events-auto cursor-pointer
              px-9 py-4 sm:px-12 sm:py-4.5
              rounded-full
              bg-black/40 backdrop-blur-md
              border border-white/25
              text-white text-sm sm:text-base font-normal tracking-[0.32em] uppercase
              shadow-[0_0_24px_rgba(255,255,255,0.06)]
              transition-all duration-700 ease-out
              hover:border-white/65 hover:bg-white/[0.07]
              hover:shadow-[0_0_42px_rgba(255,255,255,0.24)]
              hover:scale-[1.03]
              active:scale-[0.98]
              focus:outline-none
              ${phase === 'shattered' && isImageReady ? 'opacity-100' : 'opacity-0 pointer-events-none'}
            `}
          >
            FEEL MY EYES
          </button>
        </div>
      )}
    </main>
  );
}
