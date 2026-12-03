const wholeFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export const Formats = {
  whole(value: number): string {
    return wholeFormat.format(value);
  },
};
