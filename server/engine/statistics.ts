export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  let sumSq = 0;
  for (const v of values) {
    const d = v - m;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (values.length - 1));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function crossSectionalZScores(rawValues: Array<number | null>): number[] {
  const valid = rawValues.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length < 2) {
    return rawValues.map(() => 0);
  }
  const m = mean(valid);
  const s = stdDev(valid);
  if (s < 1e-9) {
    return rawValues.map(() => 0);
  }
  return rawValues.map((v) => {
    if (v === null || !Number.isFinite(v)) return 0;
    // Winsorize at ±2.75 standard deviations to prevent extreme outlier distortion
    return clamp((v - m) / s, -2.75, 2.75);
  });
}

function rankArray(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
      j++;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

export function pearsonCorrelation(x: number[], y: number[]): number {
  if (x.length !== y.length || x.length < 3) return 0;
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  return denom < 1e-12 ? 0 : clamp(num / denom, -1, 1);
}

/**
 * Spearman Rank Information Coefficient (IC) — robust non-parametric measure of factor predictive power.
 */
export function spearmanCorrelation(x: number[], y: number[]): number {
  if (x.length !== y.length || x.length < 3) return 0;
  return pearsonCorrelation(rankArray(x), rankArray(y));
}

export function tStatisticFromSeries(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const s = stdDev(values);
  if (s < 1e-9) return 0;
  return (m / s) * Math.sqrt(values.length);
}

/**
 * Solve linear system A * w = b via Gauss-Jordan elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) continue;

    if (pivotRow !== col) {
      [M[col], M[pivotRow]] = [M[pivotRow], M[col]];
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

/**
 * L2-regularized Ridge Regression: minimizes ||Xw - y||^2 + lambda * ||w||^2 (intercept unpenalized).
 */
export function fitRidgeRegression(
  X: number[][],
  y: number[],
  lambda = 25
): { intercept: number; weights: number[] } {
  const n = X.length;
  if (n === 0 || X[0].length === 0) {
    return { intercept: 0, weights: [] };
  }
  const p = X[0].length;
  const d = p + 1; // index 0 is intercept
  const XtX: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const Xty: number[] = new Array<number>(d).fill(0);

  for (let i = 0; i < n; i++) {
    const row = [1, ...X[i]];
    const yi = y[i];
    for (let j = 0; j < d; j++) {
      Xty[j] += row[j] * yi;
      for (let k = j; k < d; k++) {
        XtX[j][k] += row[j] * row[k];
      }
    }
  }

  for (let j = 0; j < d; j++) {
    for (let k = 0; k < j; k++) {
      XtX[j][k] = XtX[k][j];
    }
    if (j > 0) {
      XtX[j][j] += lambda;
    } else {
      XtX[j][j] += 1e-6;
    }
  }

  const sol = solveLinearSystem(XtX, Xty);
  return {
    intercept: sol[0],
    weights: sol.slice(1),
  };
}

export function sigmoid(z: number): number {
  const clipped = clamp(z, -20, 20);
  return 1 / (1 + Math.exp(-clipped));
}

/**
 * L2-regularized 1D/multi-D Logistic Regression for calibrated outperformance probabilities.
 */
export function fitLogisticCalibration(
  scores: number[],
  labels: number[], // 1 = outperformed benchmark, 0 = underperformed
  l2 = 1.5
): { intercept: number; slope: number } {
  if (scores.length < 10) {
    return { intercept: 0, slope: 0.45 };
  }

  let b0 = 0;
  let b1 = 0.5;
  const lr = 0.08;
  const n = scores.length;

  for (let iter = 0; iter < 180; iter++) {
    let g0 = 0;
    let g1 = 0;
    for (let i = 0; i < n; i++) {
      const p = sigmoid(b0 + b1 * scores[i]);
      const err = p - labels[i];
      g0 += err;
      g1 += err * scores[i];
    }
    g0 /= n;
    g1 = g1 / n + (l2 / n) * b1;

    b0 -= lr * g0;
    b1 -= lr * g1;
  }

  return {
    intercept: clamp(b0, -2.5, 2.5),
    slope: clamp(b1, 0.05, 3.0),
  };
}

export function computeMaxDrawdown(prices: number[]): number {
  if (prices.length < 2) return 0;
  let peak = prices[0];
  let maxDd = 0;
  for (const p of prices) {
    if (p > peak) peak = p;
    if (peak > 0) {
      const dd = (p - peak) / peak;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return maxDd; // Negative decimal, e.g. -0.22
}

export function computeDownsideDeviation(dailyReturns: number[]): number {
  const negatives = dailyReturns.filter((r) => r < 0);
  if (negatives.length < 2) return 0;
  const sumSq = negatives.reduce((acc, r) => acc + r * r, 0);
  return Math.sqrt(sumSq / dailyReturns.length) * Math.sqrt(252);
}

export function computeBeta(assetReturns: number[], benchReturns: number[]): number {
  const n = Math.min(assetReturns.length, benchReturns.length);
  if (n < 20) return 1.0;
  const a = assetReturns.slice(-n);
  const b = benchReturns.slice(-n);
  const ma = mean(a);
  const mb = mean(b);
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    cov += (a[i] - ma) * (b[i] - mb);
    varB += (b[i] - mb) * (b[i] - mb);
  }
  return varB < 1e-12 ? 1.0 : clamp(cov / varB, -0.5, 3.0);
}
