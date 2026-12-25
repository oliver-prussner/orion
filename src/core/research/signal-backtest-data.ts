import type { OutlookHorizon } from "@/core/finance";
import type { SizeBand } from "./signal-backtest";
import type { SignalKind } from "./signals";

/**
 * Measured by the "Backtest" workflow, part `signals`, run 51736358604 on 25
 * December 2026 (https://github.com/oliver-prussner/orion/actions/runs/51736358604).
 * Copied from its log, never edited by hand: run it again and replace the lot.
 * Fractions, share less S&P 500 fund (SPY), dividends left out.
 */
export interface BacktestRow {
  readonly measured: number;
  readonly mean: string;
  /** Standard error of the mean, grouped by calendar year. */
  readonly error: string;
  /** Share of cases that beat the fund. */
  readonly beat: string;
  /** Mean less the average company of the same size in the same months. */
  readonly overAverage: string;
  readonly errorOverAverage: string;
}

export const BACKTEST_DATA: {
  readonly period: string;
  readonly results: Partial<Record<SignalKind, Record<SizeBand, Record<OutlookHorizon, BacktestRow>>>>;
} = {
  period: "January 2010 to November 2025",
  results: {
    insider_buying: {
      small: {
        1: { measured: 9077, mean: "0.0086", error: "0.0046", beat: "0.4734", overAverage: "0.0122", errorOverAverage: "0.0031" },
        3: { measured: 9009, mean: "0.0034", error: "0.0131", beat: "0.4345", overAverage: "0.0213", errorOverAverage: "0.0067" },
        6: { measured: 8922, mean: "-0.0020", error: "0.0246", beat: "0.4194", overAverage: "0.0282", errorOverAverage: "0.0118" },
        12: { measured: 8845, mean: "-0.0137", error: "0.0282", beat: "0.3979", overAverage: "0.0407", errorOverAverage: "0.0209" },
      },
      medium: {
        1: { measured: 7557, mean: "0.0035", error: "0.0032", beat: "0.4937", overAverage: "0.0080", errorOverAverage: "0.0025" },
        3: { measured: 7460, mean: "-0.0030", error: "0.0094", beat: "0.4611", overAverage: "0.0058", errorOverAverage: "0.0036" },
        6: { measured: 7369, mean: "-0.0067", error: "0.0187", beat: "0.4425", overAverage: "0.0089", errorOverAverage: "0.0051" },
        12: { measured: 7385, mean: "-0.0147", error: "0.0279", beat: "0.4141", overAverage: "0.0137", errorOverAverage: "0.0088" },
      },
      large: {
        1: { measured: 7087, mean: "-0.0019", error: "0.0019", beat: "0.4800", overAverage: "-0.0002", errorOverAverage: "0.0020" },
        3: { measured: 7015, mean: "-0.0031", error: "0.0060", beat: "0.4803", overAverage: "0.0027", errorOverAverage: "0.0029" },
        6: { measured: 6890, mean: "-0.0125", error: "0.0107", beat: "0.4592", overAverage: "0.0006", errorOverAverage: "0.0037" },
        12: { measured: 6968, mean: "-0.0343", error: "0.0166", beat: "0.4181", overAverage: "-0.0066", errorOverAverage: "0.0072" },
      },
    },
    late_report: {
      small: {
        1: { measured: 2961, mean: "-0.0219", error: "0.0122", beat: "0.4022", overAverage: "-0.0146", errorOverAverage: "0.0103" },
        3: { measured: 2916, mean: "-0.0910", error: "0.0214", beat: "0.2990", overAverage: "-0.0650", errorOverAverage: "0.0115" },
        6: { measured: 2813, mean: "-0.1526", error: "0.0338", beat: "0.2865", overAverage: "-0.1059", errorOverAverage: "0.0166" },
        12: { measured: 2775, mean: "-0.2748", error: "0.0411", beat: "0.2591", overAverage: "-0.1981", errorOverAverage: "0.0265" },
      },
      medium: {
        1: { measured: 957, mean: "-0.0078", error: "0.0065", beat: "0.4556", overAverage: "-0.0017", errorOverAverage: "0.0072" },
        3: { measured: 946, mean: "-0.0571", error: "0.0132", beat: "0.3805", overAverage: "-0.0342", errorOverAverage: "0.0129" },
        6: { measured: 942, mean: "-0.0905", error: "0.0221", beat: "0.3535", overAverage: "-0.0583", errorOverAverage: "0.0166" },
        12: { measured: 921, mean: "-0.1144", error: "0.0352", beat: "0.3616", overAverage: "-0.0704", errorOverAverage: "0.0218" },
      },
      large: {
        1: { measured: 346, mean: "-0.0151", error: "0.0066", beat: "0.4682", overAverage: "-0.0151", errorOverAverage: "0.0078" },
        3: { measured: 345, mean: "-0.0399", error: "0.0122", beat: "0.4203", overAverage: "-0.0341", errorOverAverage: "0.0114" },
        6: { measured: 338, mean: "-0.0620", error: "0.0205", beat: "0.4142", overAverage: "-0.0478", errorOverAverage: "0.0151" },
        12: { measured: 327, mean: "-0.1477", error: "0.0324", beat: "0.3364", overAverage: "-0.1194", errorOverAverage: "0.0245" },
      },
    },
    auditor_change: {
      small: {
        1: { measured: 1800, mean: "-0.0056", error: "0.0106", beat: "0.3767", overAverage: "-0.0016", errorOverAverage: "0.0092" },
        3: { measured: 1777, mean: "-0.0570", error: "0.0230", beat: "0.3562", overAverage: "-0.0380", errorOverAverage: "0.0117" },
        6: { measured: 1748, mean: "-0.1409", error: "0.0274", beat: "0.3152", overAverage: "-0.1021", errorOverAverage: "0.0162" },
        12: { measured: 1724, mean: "-0.2440", error: "0.0399", beat: "0.2697", overAverage: "-0.1741", errorOverAverage: "0.0330" },
      },
      medium: {
        1: { measured: 785, mean: "-0.0104", error: "0.0107", beat: "0.4395", overAverage: "-0.0080", errorOverAverage: "0.0082" },
        3: { measured: 773, mean: "-0.0143", error: "0.0235", beat: "0.4049", overAverage: "-0.0028", errorOverAverage: "0.0167" },
        6: { measured: 776, mean: "-0.0476", error: "0.0447", beat: "0.3750", overAverage: "-0.0269", errorOverAverage: "0.0266" },
        12: { measured: 754, mean: "-0.0688", error: "0.0511", beat: "0.3687", overAverage: "-0.0449", errorOverAverage: "0.0274" },
      },
      large: {
        1: { measured: 300, mean: "-0.0042", error: "0.0085", beat: "0.4700", overAverage: "-0.0034", errorOverAverage: "0.0097" },
        3: { measured: 298, mean: "-0.0139", error: "0.0186", beat: "0.4027", overAverage: "-0.0044", errorOverAverage: "0.0208" },
        6: { measured: 296, mean: "-0.0402", error: "0.0211", beat: "0.3953", overAverage: "-0.0236", errorOverAverage: "0.0203" },
        12: { measured: 298, mean: "-0.0294", error: "0.0399", beat: "0.3826", overAverage: "0.0021", errorOverAverage: "0.0392" },
      },
    },
    figures_unreliable: {
      small: {
        1: { measured: 680, mean: "-0.0144", error: "0.0086", beat: "0.3941", overAverage: "-0.0035", errorOverAverage: "0.0084" },
        3: { measured: 670, mean: "-0.0596", error: "0.0132", beat: "0.3806", overAverage: "-0.0199", errorOverAverage: "0.0150" },
        6: { measured: 647, mean: "-0.0734", error: "0.0308", beat: "0.3771", overAverage: "-0.0127", errorOverAverage: "0.0233" },
        12: { measured: 654, mean: "-0.1304", error: "0.0434", beat: "0.3930", overAverage: "-0.0344", errorOverAverage: "0.0390" },
      },
      medium: {
        1: { measured: 443, mean: "-0.0134", error: "0.0097", beat: "0.4221", overAverage: "-0.0044", errorOverAverage: "0.0151" },
        3: { measured: 434, mean: "-0.0443", error: "0.0149", beat: "0.4263", overAverage: "-0.0097", errorOverAverage: "0.0310" },
        6: { measured: 423, mean: "-0.0559", error: "0.0224", beat: "0.4137", overAverage: "-0.0139", errorOverAverage: "0.0388" },
        12: { measured: 435, mean: "-0.0733", error: "0.0435", beat: "0.5011", overAverage: "-0.0196", errorOverAverage: "0.0608" },
      },
      large: {
        1: { measured: 125, mean: "-0.0193", error: "0.0158", beat: "0.4000", overAverage: "-0.0170", errorOverAverage: "0.0144" },
        3: { measured: 122, mean: "-0.0240", error: "0.0173", beat: "0.4590", overAverage: "-0.0150", errorOverAverage: "0.0138" },
        6: { measured: 125, mean: "-0.0377", error: "0.0256", beat: "0.4560", overAverage: "-0.0202", errorOverAverage: "0.0249" },
        12: { measured: 122, mean: "-0.1247", error: "0.0513", beat: "0.3279", overAverage: "-0.0907", errorOverAverage: "0.0450" },
      },
    },
  },
};
