/**
 * Optimal assignment (the Hungarian / Kuhn–Munkres method, shortest-augmenting-path form with
 * potentials, O(n²·m)).
 *
 * Why optimal rather than greedy: block matching pairs every reference block with at most one
 * implementation block. Greedy nearest-first lets one early pair steal the partner a later block
 * needed, so three identical "Edit" buttons, reordered, come out as two mismatches and a swap.
 * The optimal assignment minimises the total cost over all pairs at once, so each repeated label
 * lands on the partner that keeps the whole page cheapest.
 *
 * Why an "unmatched" option: a block that exists on only one side must stay unmatched rather than
 * be forced onto some unrelated block. {@link assignWithThreshold} lets every row and column opt out
 * at a fixed price, so a pair is formed only when it is cheaper than leaving both sides alone.
 */

/** The result of an assignment: for each row, its column index, or -1 when unassigned. */
export interface Assignment {
  /** `rowToCol[i]` = column assigned to row i, or -1. */
  readonly rowToCol: readonly number[];
  /** `colToRow[j]` = row assigned to column j, or -1. */
  readonly colToRow: readonly number[];
  /** Sum of the costs of the assigned pairs only. */
  readonly totalCost: number;
}

/** One matched pair with its cost. */
export interface MatchedPair {
  readonly row: number;
  readonly col: number;
  readonly cost: number;
}

/** The result of a thresholded assignment. */
export interface ThresholdAssignment extends Assignment {
  readonly pairs: readonly MatchedPair[];
  readonly unmatchedRows: readonly number[];
  readonly unmatchedCols: readonly number[];
}

/**
 * Validates a cost matrix and returns its shape. Entries must be finite numbers or `+Infinity`
 * (meaning "this pair is forbidden"); every row must have the same length.
 */
function validateMatrix(cost: readonly (readonly number[])[]): { rows: number; cols: number } {
  if (!Array.isArray(cost)) throw new TypeError("cost matrix must be an array of rows");
  const rows = cost.length;
  if (rows === 0) return { rows: 0, cols: 0 };
  const first = cost[0];
  if (!Array.isArray(first)) throw new TypeError("cost matrix row 0 is not an array");
  const cols = first.length;
  for (let i = 0; i < rows; i++) {
    const row = cost[i];
    if (!Array.isArray(row)) throw new TypeError(`cost matrix row ${i} is not an array`);
    if (row.length !== cols) {
      throw new RangeError(`cost matrix is ragged: row ${i} has ${row.length} entries, row 0 has ${cols}`);
    }
    for (let j = 0; j < cols; j++) {
      const v = row[j];
      if (typeof v !== "number" || Number.isNaN(v) || v === -Infinity) {
        throw new TypeError(`cost[${i}][${j}] must be a finite number or +Infinity, got ${String(v)}`);
      }
    }
  }
  return { rows, cols };
}

/**
 * Core solver for rows ≤ cols over finite costs. Every row is assigned. Returns row → column.
 * Indices are 1-based internally (index 0 is the virtual start column), as in the classical
 * formulation.
 */
function solveRowsLeqCols(c: readonly (readonly number[])[], n: number, m: number): number[] {
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1); // p[j] = row assigned to column j (1-based), 0 = free
  const way = new Int32Array(m + 1);
  const minv = new Float64Array(m + 1);
  const used = new Uint8Array(m + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    minv.fill(Infinity);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0]!;
      const row = c[i0 - 1]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = row[j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  const rowToCol = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    const row = p[j]!;
    if (row > 0) rowToCol[row - 1] = j - 1;
  }
  return rowToCol;
}

/**
 * Minimum-cost assignment for a rectangular cost matrix.
 *
 * With n rows and m columns, min(n, m) pairs are formed and the rest stay unassigned (-1).
 * A `+Infinity` entry forbids that pair; if a full min(n, m) assignment can only be completed
 * through forbidden pairs, those rows are left unassigned instead. Costs may be negative.
 *
 * Deterministic: the same matrix always yields the same assignment, ties included.
 */
export function hungarian(cost: readonly (readonly number[])[]): Assignment {
  const { rows, cols } = validateMatrix(cost);
  if (rows === 0 || cols === 0) {
    return { rowToCol: new Array<number>(rows).fill(-1), colToRow: new Array<number>(cols).fill(-1), totalCost: 0 };
  }

  // Replace +Infinity with a finite cost larger than any assignment of finite pairs could reach,
  // so the solver's potentials stay finite while forbidden pairs are still chosen last.
  let maxAbs = 0;
  for (const row of cost) for (const v of row) if (Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v));
  const forbidden = (maxAbs + 1) * (Math.min(rows, cols) + 1) * 2;
  const finite = (r: readonly number[]): number[] => r.map((v) => (v === Infinity ? forbidden : v));

  const transpose = rows > cols;
  let rowToCol: number[];
  if (!transpose) {
    rowToCol = solveRowsLeqCols(cost.map(finite), rows, cols);
  } else {
    const t: number[][] = [];
    for (let j = 0; j < cols; j++) {
      const r: number[] = [];
      for (let i = 0; i < rows; i++) {
        const v = cost[i]![j]!;
        r.push(v === Infinity ? forbidden : v);
      }
      t.push(r);
    }
    const colToRowT = solveRowsLeqCols(t, cols, rows);
    rowToCol = new Array<number>(rows).fill(-1);
    colToRowT.forEach((i, j) => {
      if (i >= 0) rowToCol[i] = j;
    });
  }

  const colToRow = new Array<number>(cols).fill(-1);
  let totalCost = 0;
  for (let i = 0; i < rows; i++) {
    const j = rowToCol[i]!;
    if (j < 0) continue;
    const v = cost[i]![j]!;
    if (v === Infinity) {
      rowToCol[i] = -1;
      continue;
    }
    colToRow[j] = i;
    totalCost += v;
  }
  return { rowToCol, colToRow, totalCost };
}

/**
 * Optimal partial assignment: pairs costing more than `maxCost` are never formed, and a row or
 * column may stay unmatched.
 *
 * Formulation: each unmatched row and each unmatched column costs `maxCost / 2`, so forming a
 * pair (i, j) is worth it exactly when its cost is at most `maxCost`, the price of leaving both
 * sides alone. Among all such partial matchings the one with the least total cost (pairs plus
 * unmatched penalties) is returned. A pair costing exactly `maxCost` is kept.
 *
 * Solved as one square Hungarian problem of size rows + cols: the real cost block, a diagonal of
 * "row unmatched" and "column unmatched" options, and a zero block that absorbs the unused
 * options.
 */
export function assignWithThreshold(
  cost: readonly (readonly number[])[],
  maxCost: number,
): ThresholdAssignment {
  const { rows, cols } = validateMatrix(cost);
  if (typeof maxCost !== "number" || !Number.isFinite(maxCost) || maxCost < 0) {
    throw new RangeError(`maxCost must be a finite number ≥ 0, got ${String(maxCost)}`);
  }
  const size = rows + cols;
  // A hair above maxCost/2 so that a pair at exactly maxCost beats two unmatched options.
  const skip = maxCost / 2 + Math.max(1e-12, Math.abs(maxCost) * 1e-12);

  const big: number[][] = [];
  for (let i = 0; i < size; i++) {
    const r = new Array<number>(size);
    for (let j = 0; j < size; j++) {
      if (i < rows && j < cols) {
        const v = cost[i]![j]!;
        r[j] = v > maxCost ? Infinity : v;
      } else if (i < rows) {
        r[j] = j - cols === i ? skip : Infinity; // row i unmatched
      } else if (j < cols) {
        r[j] = i - rows === j ? skip : Infinity; // column j unmatched
      } else {
        r[j] = 0; // an unused option meets another unused option
      }
    }
    big.push(r);
  }

  const solved = hungarian(big);
  const rowToCol = new Array<number>(rows).fill(-1);
  const colToRow = new Array<number>(cols).fill(-1);
  const pairs: MatchedPair[] = [];
  let totalCost = 0;
  for (let i = 0; i < rows; i++) {
    const j = solved.rowToCol[i]!;
    if (j >= 0 && j < cols) {
      const c = cost[i]![j]!;
      rowToCol[i] = j;
      colToRow[j] = i;
      pairs.push({ row: i, col: j, cost: c });
      totalCost += c;
    }
  }
  const unmatchedRows: number[] = [];
  rowToCol.forEach((j, i) => {
    if (j < 0) unmatchedRows.push(i);
  });
  const unmatchedCols: number[] = [];
  colToRow.forEach((i, j) => {
    if (i < 0) unmatchedCols.push(j);
  });
  return { rowToCol, colToRow, totalCost, pairs, unmatchedRows, unmatchedCols };
}
