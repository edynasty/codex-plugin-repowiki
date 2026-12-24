declare module "react-native" {
  import type * as React from "react";

  export type StyleProp<T> = T | T[] | false | null | undefined;
  export type ViewStyle = Record<string, any>;
  export type TextStyle = Record<string, any>;

  export interface LayoutRectangle {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  export interface LayoutChangeEvent {
    nativeEvent: {
      layout: LayoutRectangle;
    };
  }

  export interface NativeScrollEvent {
    contentOffset: { x: number; y: number };
    contentSize: { width: number; height: number };
    layoutMeasurement: { width: number; height: number };
  }

  export interface NativeSyntheticEvent<T> {
    nativeEvent: T;
  }

  export interface GestureResponderEvent {
    nativeEvent: Record<string, any>;
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }

  export interface PanResponderGestureState {
    dx: number;
    dy: number;
    vx: number;
    vy: number;
    moveX: number;
    moveY: number;
    x0: number;
    y0: number;
  }

  export interface PanResponderInstance {
    panHandlers: Record<string, any>;
  }

  export const PanResponder: {
    create: (config: {
      onStartShouldSetPanResponder?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => boolean;
      onMoveShouldSetPanResponder?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => boolean;
      onPanResponderGrant?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => void;
      onPanResponderMove?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => void;
      onPanResponderRelease?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => void;
      onPanResponderTerminate?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => void;
      onPanResponderTerminationRequest?: (
        evt: GestureResponderEvent,
        gestureState: PanResponderGestureState,
      ) => boolean;
    }) => PanResponderInstance;
  };

  export interface ViewProps {
    style?: StyleProp<ViewStyle>;
    children?: React.ReactNode;
    onLayout?: (event: LayoutChangeEvent) => void;
    pointerEvents?: "auto" | "none" | "box-none" | "box-only";
    [key: string]: any;
  }
  export const View: React.ComponentType<ViewProps>;

  export interface TextProps {
    style?: StyleProp<TextStyle>;
    children?: React.ReactNode;
    numberOfLines?: number;
    selectable?: boolean;
    ellipsizeMode?: "head" | "middle" | "tail" | "clip";
    [key: string]: any;
  }
  export const Text: React.ComponentType<TextProps>;

  export interface PressableProps {
    style?:
      | StyleProp<ViewStyle>
      | ((state: { pressed: boolean; hovered?: boolean }) => StyleProp<ViewStyle>);
    children?:
      | React.ReactNode
      | ((state: { pressed: boolean; hovered?: boolean }) => React.ReactNode);
    onPress?: (event: GestureResponderEvent) => void;
    onHoverIn?: () => void;
    onHoverOut?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    [key: string]: any;
  }
  export const Pressable: React.ComponentType<PressableProps>;

  export interface ScrollViewProps extends ViewProps {
    horizontal?: boolean;
    showsHorizontalScrollIndicator?: boolean;
    showsVerticalScrollIndicator?: boolean;
    contentContainerStyle?: StyleProp<ViewStyle>;
    scrollEventThrottle?: number;
    onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  }
  export class ScrollView extends React.Component<ScrollViewProps> {
    scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
    scrollToEnd(options?: { animated?: boolean }): void;
  }

  export interface TextInputProps extends ViewProps {
    value?: string;
    defaultValue?: string;
    placeholder?: string;
    placeholderTextColor?: string;
    onChangeText?: (text: string) => void;
    onSubmitEditing?: () => void;
    multiline?: boolean;
    numberOfLines?: number;
    editable?: boolean;
    autoFocus?: boolean;
    secureTextEntry?: boolean;
  }
  export const TextInput: React.ComponentType<TextInputProps>;
}

declare module "react-native-web" {
  import type * as React from "react";
  export * from "react-native";
  export function render(element: React.ReactElement, root: Element): { unmount(): void };
}
