declare module 'lucide-react' {
  import type { ForwardRefExoticComponent, RefAttributes, SVGProps } from 'react';
  export type LucideProps = SVGProps<SVGSVGElement> & {
    size?: string | number;
    strokeWidth?: string | number;
    absoluteStrokeWidth?: boolean;
  };
  export type LucideIcon = ForwardRefExoticComponent<
    Omit<LucideProps, 'ref'> & RefAttributes<SVGSVGElement>
  >;
  const icon: LucideIcon;
  export const Upload: LucideIcon;
  export const FileText: LucideIcon;
  export const AlertTriangle: LucideIcon;
  export const CheckCircle2: LucideIcon;
  export const Loader2: LucideIcon;
  export const History: LucideIcon;
  export const GitMerge: LucideIcon;
  export const Download: LucideIcon;
  export const Printer: LucideIcon;
  export const Share2: LucideIcon;
  export const ArrowRight: LucideIcon;
  export const Check: LucideIcon;
  export const Send: LucideIcon;
  export const Bot: LucideIcon;
  export const User: LucideIcon;
  export const Wrench: LucideIcon;
  export const Receipt: LucideIcon;
  export const PieChart: LucideIcon;
  export const MessageSquare: LucideIcon;
  export const Plus: LucideIcon;
  export const Users: LucideIcon;
  export const ShieldCheck: LucideIcon;
}
