import React, { type ReactNode } from "react";

type ChildrenProps = { id?: string; children?: ReactNode };
export type StackColor =
  | "canvas" | "surface" | "surface-strong" | "primary" | "secondary"
  | "accent" | "success" | "warning" | "danger" | "clear";
export interface StackStyle {
  padding?: number;
  width?: number;
  height?: number;
  min_width?: number;
  min_height?: number;
  max_width?: number;
  max_height?: number;
  fill_width?: boolean;
  fill_height?: boolean;
  background?: StackColor;
  foreground?: StackColor;
  corner_radius?: number;
  border_color?: StackColor;
  border_width?: number;
  font_size?: number;
  font_weight?: "regular" | "medium" | "semibold" | "bold";
  shadow?: "none" | "small" | "medium";
}
export interface StackProps extends ChildrenProps {
  axis?: "vertical" | "horizontal";
  alignment?: "leading" | "center" | "trailing";
  spacing?: number;
  style?: StackStyle;
}
export const VStack = (props: ChildrenProps) => <vstack {...props} />;
export const HStack = (props: ChildrenProps) => <hstack {...props} />;
export const Stack = (props: StackProps) => <atlas-stack {...props} />;
export const Text = ({ children, ...props }: ChildrenProps & { value?: string }) => <atlas-text {...props}>{children}</atlas-text>;
export const Image = (props: { id?: string; source: string }) => <atlas-image id={props.id} url={props.source} />;
export const Icon = Image;
export const Spacer = (props: { id?: string }) => <atlas-spacer {...props} />;
export const Progress = (props: { id?: string; value: number }) => <atlas-progress {...props} />;
export type Color = string;
export type KeyboardShortcut = { modifiers: string[]; key: string };

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      vstack: Record<string, unknown>; hstack: Record<string, unknown>; "atlas-stack": Record<string, unknown>; "atlas-text": Record<string, unknown>;
      "atlas-image": Record<string, unknown>; "atlas-spacer": Record<string, unknown>; "atlas-progress": Record<string, unknown>;
    }
  }
}
