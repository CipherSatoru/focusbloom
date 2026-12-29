import React from 'react';
import Svg, { Path, Circle, Rect, Line } from 'react-native-svg';

interface IconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export const ShieldIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 2.5L4.5 5.5V11.2C4.5 16.1 7.7 20.5 12 21.8C16.3 20.5 19.5 16.1 19.5 11.2V5.5L12 2.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M9.2 12.2L11.2 14.2L15.2 10"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="4.5" y="10.5" width="15" height="10" rx="2.5" stroke={color} strokeWidth={strokeWidth} />
    <Path
      d="M8 10.5V7.5C8 5.29 9.79 3.5 12 3.5C14.21 3.5 16 5.29 16 7.5V10.5"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
    <Circle cx="12" cy="15.5" r="1.2" fill={color} />
  </Svg>
);

export const HomeIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3.5 10.5L12 3.5L20.5 10.5V19.5C20.5 20.33 19.83 21 19 21H5C4.17 21 3.5 20.33 3.5 19.5V10.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M9.5 21V14.5H14.5V21" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const CalendarIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3.5" y="5" width="17" height="15.5" rx="2.5" stroke={color} strokeWidth={strokeWidth} />
    <Line x1="3.5" y1="10" x2="20.5" y2="10" stroke={color} strokeWidth={strokeWidth} />
    <Line x1="8" y1="3" x2="8" y2="6.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="16" y1="3" x2="16" y2="6.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const ClockIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth={strokeWidth} />
    <Path d="M12 7.5V12L15 14" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const BellIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6.5 10C6.5 6.96 8.96 4.5 12 4.5C15.04 4.5 17.5 6.96 17.5 10V14.5L19.5 17.5H4.5L6.5 14.5V10Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M9.8 18C10.2 19.2 11 20 12 20C13 20 13.8 19.2 14.2 18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const ChartIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M4 19.5H20" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Rect x="5.5" y="12.5" width="3" height="7" rx="1" stroke={color} strokeWidth={strokeWidth} />
    <Rect x="10.5" y="8.5" width="3" height="11" rx="1" stroke={color} strokeWidth={strokeWidth} />
    <Rect x="15.5" y="5" width="3" height="14.5" rx="1" stroke={color} strokeWidth={strokeWidth} />
  </Svg>
);

export const SettingsIcon: React.FC<IconProps> = ({ size = 20, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth={strokeWidth} />
    <Path
      d="M19.4 15A1.65 1.65 0 0 0 19.73 16.82L19.79 16.88A2 2 0 1 1 16.96 19.71L16.9 19.65A1.65 1.65 0 0 0 15.08 19.32A1.65 1.65 0 0 0 14.08 20.83V21A2 2 0 1 1 10.08 21V20.91A1.65 1.65 0 0 0 9 19.4A1.65 1.65 0 0 0 7.18 19.73L7.12 19.79A2 2 0 1 1 4.29 16.96L4.35 16.9A1.65 1.65 0 0 0 4.68 15.08A1.65 1.65 0 0 0 3.17 14.08H3A2 2 0 1 1 3 10.08H3.09A1.65 1.65 0 0 0 4.6 9A1.65 1.65 0 0 0 4.27 7.18L4.21 7.12A2 2 0 1 1 7.04 4.29L7.1 4.35A1.65 1.65 0 0 0 8.92 4.68H9A1.65 1.65 0 0 0 10 3.17V3A2 2 0 1 1 14 3V3.09A1.65 1.65 0 0 0 15 4.6A1.65 1.65 0 0 0 16.82 4.27L16.88 4.21A2 2 0 1 1 19.71 7.04L19.65 7.1A1.65 1.65 0 0 0 19.32 8.92V9A1.65 1.65 0 0 0 20.83 10H21A2 2 0 1 1 21 14H20.91A1.65 1.65 0 0 0 19.4 15Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 2.2 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M5 12.5L9.8 17.3L19.5 7.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const DownloadIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 4V15.5M12 15.5L7.5 11M12 15.5L16.5 11" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M4.5 19.5H19.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const AlertIcon: React.FC<IconProps> = ({ size = 18, color = '#A64234', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={strokeWidth} />
    <Line x1="12" y1="8" x2="12" y2="12.8" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Circle cx="12" cy="16.2" r="1" fill={color} />
  </Svg>
);

export const QrCodeIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="4" y="4" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
    <Rect x="14" y="4" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
    <Rect x="4" y="14" width="6" height="6" rx="1" stroke={color} strokeWidth={strokeWidth} />
    <Path d="M14 14H17V17H14V14ZM18 18H20V20H18V18Z" stroke={color} strokeWidth={strokeWidth} />
  </Svg>
);

export const BookIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4.5 5.5C4.5 4.67 5.17 4 6 4H11.5C12.33 4 13 4.67 13 5.5V19.5C13 18.67 12.33 18 11.5 18H4.5V5.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
    />
    <Path
      d="M19.5 5.5C19.5 4.67 18.83 4 18 4H12.5V18H19.5V5.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
    />
  </Svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5A7.5 7.5 0 1 0 19.5 14.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 18, color = '#244B36', strokeWidth = 2 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="12" y1="5" x2="12" y2="19" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="5" y1="12" x2="19" y2="12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 18, color = '#555952', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M9 6L15 12L9 18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 18, color = '#555952', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M15 6L9 12L15 18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const FlameIcon: React.FC<IconProps> = ({ size = 18, color = '#1A73E8', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12.5 3.5C12.5 7 9 8.8 9 13.2C9 16 10.6 18 12.2 18.8C11.5 17.4 11.7 15.8 12.8 14.8C13.6 16.2 14.2 17.5 13.6 19.2C16.2 18.4 18 15.9 18 12.8C18 8.9 15.4 6 12.5 3.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M8.5 19.5C6.8 18.2 6 16.3 6 14.2C6 11.8 7.2 10 8.5 8.8" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const MenuIcon: React.FC<IconProps> = ({ size = 22, color = '#1F1F1F', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="4" y1="7" x2="20" y2="7" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="4" y1="12" x2="20" y2="12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="4" y1="17" x2="15" y2="17" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const MoreVerticalIcon: React.FC<IconProps> = ({ size = 20, color = '#1F1F1F' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="6" r="1.6" fill={color} />
    <Circle cx="12" cy="12" r="1.6" fill={color} />
    <Circle cx="12" cy="18" r="1.6" fill={color} />
  </Svg>
);

export const XIcon: React.FC<IconProps> = ({ size = 18, color = '#444746', strokeWidth = 2 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="6" y1="6" x2="18" y2="18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="18" y1="6" x2="6" y2="18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const GlobeIcon: React.FC<IconProps> = ({ size = 18, color = '#1A73E8', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth={strokeWidth} />
    <Path d="M3.8 12H20.2" stroke={color} strokeWidth={strokeWidth} />
    <Path d="M12 3.5C14.5 6.2 15.8 9 15.8 12C15.8 15 14.5 17.8 12 20.5C9.5 17.8 8.2 15 8.2 12C8.2 9 9.5 6.2 12 3.5Z" stroke={color} strokeWidth={strokeWidth} />
  </Svg>
);

export const TrophyIcon: React.FC<IconProps> = ({ size = 18, color = '#1A73E8', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M8 4H16V10C16 12.2 14.2 14 12 14C9.8 14 8 12.2 8 10V4Z" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" />
    <Path d="M8 6H5.5C5.5 8.5 6.5 10 8 10.5M16 6H18.5C18.5 8.5 17.5 10 16 10.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="12" y1="14" x2="12" y2="18.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="8.5" y1="19" x2="15.5" y2="19" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

export const ZapIcon: React.FC<IconProps> = ({ size = 18, color = '#1A73E8', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M13 3L5.5 13.5H12L11 21L18.5 10.5H12L13 3Z" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const HelpCircleIcon: React.FC<IconProps> = ({ size = 18, color = '#444746', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth={strokeWidth} />
    <Path d="M9.6 9.5C9.9 8.2 10.9 7.5 12.2 7.5C13.6 7.5 14.6 8.4 14.6 9.7C14.6 10.8 13.8 11.4 12.8 12C12.2 12.4 12 12.8 12 13.6" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Circle cx="12" cy="16.4" r="1" fill={color} />
  </Svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 16, color = '#B3261E', strokeWidth = 1.8 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M4.5 7H19.5M9.5 7V5C9.5 4.45 9.95 4 10.5 4H13.5C14.05 4 14.5 4.45 14.5 5V7M7 7L7.8 19C7.85 19.6 8.35 20 8.95 20H15.05C15.65 20 16.15 19.6 16.2 19L17 7" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size = 18, color = '#444746', strokeWidth = 1.9 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M6 9L12 15L18 9" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

/**
 * Custom minimal botanical illustration scaling cleanly across all 10 XP stages (Seed -> Still Forest).
 * Zero raw emojis.
 */
export const SproutStageSvg: React.FC<{
  level: number;
  size?: number;
  primaryColor: string;
  accentColor: string;
}> = ({ level, size = 48, primaryColor, accentColor }) => {
  const safeLevel = Math.max(1, Math.min(10, level));
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {/* Ground line */}
      <Path d="M8 40H40" stroke={accentColor} strokeWidth="2" strokeLinecap="round" />

      {/* Level 1: Seed */}
      {safeLevel === 1 && (
        <Path
          d="M24 38C20.5 38 18 35.3 18 32C18 28.4 21.5 25 24 23C26.5 25 30 28.4 30 32C30 35.3 27.5 38 24 38Z"
          stroke={primaryColor}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      )}

      {/* Level 2-3: Sprout / Sapling */}
      {safeLevel >= 2 && safeLevel <= 3 && (
        <>
          <Path d="M24 40V22" stroke={primaryColor} strokeWidth="2.2" strokeLinecap="round" />
          <Path
            d="M24 28C24 22.5 28.5 19 33 19C33 24.2 29 28 24 28Z"
            stroke={primaryColor}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          {safeLevel >= 3 && (
            <Path
              d="M24 25C24 20 19.5 16.5 15 16.5C15 21.5 19 25 24 25Z"
              stroke={primaryColor}
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
          )}
        </>
      )}

      {/* Level 4-6: Budding / Rooted / Blooming */}
      {safeLevel >= 4 && safeLevel <= 6 && (
        <>
          <Path d="M24 40V16" stroke={primaryColor} strokeWidth="2.3" strokeLinecap="round" />
          <Path d="M24 31C24 26 29 23 34 23C34 28 29.5 31 24 31Z" stroke={primaryColor} strokeWidth="2" strokeLinejoin="round" />
          <Path d="M24 27C24 22 19 19 14 19C14 24 18.5 27 24 27Z" stroke={primaryColor} strokeWidth="2" strokeLinejoin="round" />
          {safeLevel >= 5 && (
            <Path d="M19 40C20.5 37.5 22 36.5 24 36.5C26 36.5 27.5 37.5 29 40" stroke={accentColor} strokeWidth="1.8" strokeLinecap="round" />
          )}
          <Circle cx="24" cy="13" r={safeLevel >= 6 ? 4.5 : 3} stroke={accentColor} strokeWidth="2" />
          {safeLevel >= 6 && (
            <>
              <Circle cx="18.5" cy="15.5" r="2.2" stroke={accentColor} strokeWidth="1.7" />
              <Circle cx="29.5" cy="15.5" r="2.2" stroke={accentColor} strokeWidth="1.7" />
            </>
          )}
        </>
      )}

      {/* Level 7-10: Evergreen / Canopy / Ancient Oak / Still Forest */}
      {safeLevel >= 7 && (
        <>
          <Path d="M24 40V22" stroke={accentColor} strokeWidth="2.8" strokeLinecap="round" />
          <Path
            d="M24 9C16.5 9 11 14.2 11 20.8C11 25.6 15 28.5 20.5 28.5H27.5C33 28.5 37 25.6 37 20.8C37 14.2 31.5 9 24 9Z"
            stroke={primaryColor}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {safeLevel >= 8 && (
            <Path d="M17 21C18.5 17 21.5 15 24 15C26.5 15 29.5 17 31 21" stroke={primaryColor} strokeWidth="1.7" strokeLinecap="round" />
          )}
          {safeLevel >= 9 && (
            <>
              <Path d="M11 40V33M11 33L7.5 35.5M11 33L14 35.5" stroke={primaryColor} strokeWidth="1.7" strokeLinecap="round" />
              <Path d="M37 40V33M37 33L34 35.5M37 33L40.5 35.5" stroke={primaryColor} strokeWidth="1.7" strokeLinecap="round" />
            </>
          )}
          {safeLevel === 10 && <Circle cx="24" cy="19" r="2.2" fill={accentColor} />}
        </>
      )}
    </Svg>
  );
};
