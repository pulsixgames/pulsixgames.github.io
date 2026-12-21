import React from 'react';
import { PoseGuide } from '../types/photo';

interface PoseSilhouetteProps {
  svgKey: PoseGuide['svgKey'];
  className?: string;
  strokeOpacity?: number;
}

export const PoseSilhouette: React.FC<PoseSilhouetteProps> = ({
  svgKey,
  className = 'w-full h-full',
  strokeOpacity = 0.85,
}) => {
  const stroke = `rgba(255, 250, 235, ${strokeOpacity})`;
  const accent = `rgba(245, 183, 49, ${Math.min(1, strokeOpacity + 0.08)})`;
  const props = {
    fill: 'none',
    stroke,
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  return (
    <svg
      viewBox="0 0 240 320"
      className={className}
      aria-hidden="true"
      preserveAspectRatio="xMidYMid meet"
    >
      {svgKey === 'window-lean' && (
        <g>
          {/* Soft window edge guide */}
          <line x1="42" y1="30" x2="42" y2="290" stroke={accent} strokeWidth="1.5" strokeDasharray="5 7" />
          {/* Head slightly turned toward light */}
          <ellipse cx="118" cy="96" rx="26" ry="33" {...props} />
          <path d="M104 92 Q112 96 105 103" {...props} strokeWidth="1.6" />
          {/* Neck & relaxed shoulders */}
          <path d="M110 128 L108 152 M129 127 L133 152" {...props} />
          <path d="M108 152 Q76 156 68 188 L60 278" {...props} />
          <path d="M133 152 Q166 158 176 196 L180 282" {...props} />
          {/* Bent arm resting gently near waist */}
          <path d="M84 198 Q98 228 134 240 Q152 246 160 264" {...props} strokeWidth="1.8" />
          {/* Subtle eye-line target */}
          <circle cx="118" cy="92" r="3" fill={accent} stroke="none" />
        </g>
      )}

      {svgKey === 'over-shoulder' && (
        <g>
          <ellipse cx="122" cy="92" rx="25" ry="32" {...props} />
          {/* Turn arrow hint */}
          <path d="M88 94 Q80 112 96 122" stroke={accent} strokeWidth="1.6" fill="none" strokeDasharray="4 4" />
          <path d="M116 124 L112 146 M132 124 L138 148" {...props} />
          {/* Angled shoulder closer to lens */}
          <path d="M112 146 Q74 156 64 198 L72 288" {...props} />
          <path d="M138 148 Q166 162 170 202 L162 288" {...props} />
          {/* Diagonal back seam indicating 45-degree turn */}
          <path d="M88 158 Q114 218 118 286" {...props} strokeWidth="1.7" />
          <circle cx="114" cy="90" r="3" fill={accent} stroke="none" />
        </g>
      )}

      {svgKey === 'walking-candid' && (
        <g>
          {/* Full body candid walking pose */}
          <circle cx="120" cy="64" r="19" {...props} />
          <path d="M120 83 L120 100" {...props} />
          {/* Torso */}
          <path d="M96 106 Q120 96 144 106 L138 176 L102 176 Z" {...props} />
          {/* Swinging arms */}
          <path d="M96 108 L78 152 L88 182" {...props} />
          <path d="M144 108 L162 150 L152 178" {...props} />
          {/* Natural mid-stride legs */}
          <path d="M108 176 L92 232 L78 278 L92 282" {...props} />
          <path d="M132 176 L146 226 L160 274 L174 272" {...props} />
          {/* Ground direction hint */}
          <path d="M54 290 L186 290" stroke={accent} strokeWidth="1.5" strokeDasharray="5 6" />
        </g>
      )}

      {svgKey === 'seated-relaxed' && (
        <g>
          <ellipse cx="126" cy="86" rx="24" ry="31" {...props} />
          <path d="M120 117 L118 138 M136 116 L140 138" {...props} />
          <path d="M118 138 Q86 144 82 178 L88 228" {...props} />
          <path d="M140 138 Q168 148 172 184 L164 232" {...props} />
          {/* Arms resting forward on tabletop */}
          <path d="M88 202 Q108 224 148 224" {...props} />
          <path d="M164 202 Q156 222 134 226" {...props} />
          {/* Table horizon reference */}
          <line x1="34" y1="234" x2="206" y2="234" stroke={accent} strokeWidth="1.7" />
          <ellipse cx="120" cy="240" rx="76" ry="18" stroke={stroke} strokeWidth="1.4" strokeOpacity="0.45" fill="none" />
        </g>
      )}

      {svgKey === 'three-quarter' && (
        <g>
          {/* Selfie framing oval + shoulders */}
          <ellipse cx="122" cy="126" rx="44" ry="56" {...props} />
          {/* Center-angle guideline */}
          <path d="M112 72 Q106 126 112 180" stroke={accent} strokeWidth="1.5" strokeDasharray="4 6" fill="none" />
          <path d="M78 132 L158 132" stroke={accent} strokeWidth="1.4" strokeDasharray="4 6" fill="none" />
          {/* Neck and slightly angled shoulders */}
          <path d="M104 179 L98 206 M140 179 L148 208" {...props} />
          <path d="M98 206 Q52 216 36 270" {...props} />
          <path d="M148 208 Q186 222 204 274" {...props} />
          {/* Eye level mark */}
          <circle cx="98" cy="122" r="3" fill={accent} stroke="none" />
          <circle cx="130" cy="122" r="3" fill={accent} stroke="none" />
        </g>
      )}

      {svgKey === 'soft-chin' && (
        <g>
          <ellipse cx="120" cy="122" rx="42" ry="54" {...props} />
          {/* Gentle hand curve framing jaw */}
          <path d="M72 252 Q76 198 92 174 Q102 162 110 170 Q108 190 98 214" {...props} stroke={accent} />
          <path d="M106 176 L104 202 M136 174 L144 202" {...props} />
          <path d="M104 202 Q62 214 44 272" {...props} />
          <path d="M144 202 Q184 214 198 272" {...props} />
        </g>
      )}

      {svgKey === 'side-profile' && (
        <g>
          {/* Minimalist profile contour facing light on left */}
          <path
            d="M126 68 Q166 72 166 124 Q166 164 140 182 L144 210 M126 68 Q94 74 92 106 L84 128 L94 134 L90 148 L96 154 Q94 174 114 178 L112 210"
            {...props}
          />
          {/* Light direction rays from left */}
          <path d="M36 94 L66 102 M32 126 L64 126 M36 158 L66 150" stroke={accent} strokeWidth="1.6" strokeDasharray="3 5" />
          {/* Shoulders */}
          <path d="M112 210 Q74 218 62 278" {...props} />
          <path d="M144 210 Q180 220 192 278" {...props} />
        </g>
      )}

      {svgKey === 'mirror-casual' && (
        <g>
          <ellipse cx="118" cy="86" rx="28" ry="35" {...props} />
          <path d="M108 121 L106 144 M128 121 L132 144" {...props} />
          {/* Relaxed shoulders */}
          <path d="M106 144 Q74 152 68 188 L74 278" {...props} />
          <path d="M132 144 Q164 154 170 190 L164 278" {...props} />
          {/* Phone held casually at chest height */}
          <rect x="128" y="168" width="28" height="48" rx="6" stroke={accent} strokeWidth="2" fill="none" />
          <circle cx="136" cy="176" r="2.2" fill={accent} stroke="none" />
          <path d="M104 198 L128 194" {...props} strokeWidth="1.8" />
        </g>
      )}
    </svg>
  );
};
