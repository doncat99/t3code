import { Slider } from "antd";
import type { SliderSingleProps } from "antd/es/slider";
import type { ReactNode } from "react";

export interface LevelSliderProps {
  levels: readonly string[];
  marks?: SliderSingleProps["marks"];
  value?: string;
  defaultValue?: string;
  disabled?: boolean;
  label: string;
  onChange?: (value: string) => void;
}

export default function LevelSlider({
  levels,
  marks: customMarks,
  value,
  defaultValue,
  disabled,
  label,
  onChange,
}: LevelSliderProps) {
  const resolvedValue = value ?? defaultValue ?? levels[Math.floor(levels.length / 2)] ?? levels[0];
  const resolvedIndex = Math.max(0, levels.indexOf(resolvedValue ?? ""));
  const marks = Object.fromEntries(
    Object.entries(
      customMarks ?? Object.fromEntries(levels.map((level, index) => [index, level])),
    ).map(([index, mark]) => [
      index,
      typeof mark === "object" && mark !== null && "label" in mark ? (
        {
          ...mark,
          label: (
            <span className="text-2xs leading-tight whitespace-nowrap text-muted-foreground">
              {mark.label}
            </span>
          ),
        }
      ) : (
        <span className="text-2xs leading-tight whitespace-nowrap text-muted-foreground">
          {mark as ReactNode}
        </span>
      ),
    ]),
  );
  return (
    <div className="min-w-0 w-full px-2">
      <Slider
        ariaLabelForHandle={label}
        ariaValueTextFormatterForHandle={(index) => {
          const mark = customMarks?.[index];
          return typeof mark === "string" ? mark : (levels[index] ?? "");
        }}
        marks={marks}
        max={Math.max(0, levels.length - 1)}
        min={0}
        step={1}
        tooltip={{ open: false }}
        value={resolvedIndex}
        disabled={disabled ?? false}
        onChange={(index) => {
          const next = levels[index];
          if (next !== undefined) onChange?.(next);
        }}
      />
    </div>
  );
}
