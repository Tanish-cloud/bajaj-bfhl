const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// ── Fill in your own details ──────────────────────────────────────────────────
const USER_ID = "tanishverma_21102004";
const EMAIL_ID = "tv1089@srmist.edu.in";
const ROLL = "RA2211003010888";
// ─────────────────────────────────────────────────────────────────────────────

/* ── Validation ─────────────────────────────────────────────────────────────── */
const VALID_RE = /^[A-Z]->[A-Z]$/;

function classify(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, entry: trimmed };
  if (!VALID_RE.test(trimmed)) return { valid: false, entry: trimmed };
  const [parent, child] = trimmed.split("->").map((s) => s.trim());
  if (parent === child) return { valid: false, entry: trimmed }; // self-loop
  return { valid: true, entry: trimmed, parent, child };
}

/* ── Graph helpers ───────────────────────────────────────────────────────────── */

// FIX 1: buildAdjacency now also returns parentOf so we can enforce
// the diamond rule correctly when building per-component dirAdj later.
function buildAdjacency(edges) {
  const parentOf = {}; // child -> first-seen parent

  for (const { parent, child } of edges) {
    if (parentOf[child] !== undefined) continue; // diamond rule: first parent wins
    parentOf[child] = parent;
  }

  return { parentOf };
}

function hasCycle(nodes, adj) {
  const color = {}; // 0=white, 1=gray, 2=black
  for (const n of nodes) color[n] = 0;

  function dfs(node) {
    color[node] = 1;
    for (const child of adj[node] || []) {
      if (color[child] === 1) return true;
      if (color[child] === 0 && dfs(child)) return true;
    }
    color[node] = 2;
    return false;
  }

  for (const n of nodes) {
    if (color[n] === 0 && dfs(n)) return true;
  }
  return false;
}

function buildTree(node, adj) {
  const children = adj[node] || [];
  if (!children.length) return {};
  const result = {};
  for (const child of children) {
    result[child] = buildTree(child, adj);
  }
  return result;
}

function treeDepth(node, adj) {
  const children = adj[node] || [];
  if (!children.length) return 1;
  return 1 + Math.max(...children.map((c) => treeDepth(c, adj)));
}

/* ── Main handler ────────────────────────────────────────────────────────────── */
app.post("/bfhl", (req, res) => {
  const { data } = req.body || {};

  if (!Array.isArray(data)) {
    return res.status(400).json({ error: "data must be an array of strings" });
  }

  const invalid_entries = [];
  const seenEdges = new Set();
  const duplicate_edges = [];
  const validEdges = []; // preserves input order

  for (const raw of data) {
    const r = classify(String(raw));
    if (!r.valid) {
      invalid_entries.push(r.entry);
      continue;
    }
    const key = `${r.parent}->${r.child}`;
    if (seenEdges.has(key)) {
      // FIX: push to duplicate_edges only once per unique duplicate key
      if (!duplicate_edges.includes(key)) duplicate_edges.push(key);
      continue;
    }
    seenEdges.add(key);
    validEdges.push({ parent: r.parent, child: r.child });
  }

  // FIX 1: get parentOf from buildAdjacency (diamond rule enforced here)
  const { parentOf } = buildAdjacency(validEdges);

  // Collect all nodes
  const allNodes = new Set();
  for (const { parent, child } of validEdges) {
    allNodes.add(parent);
    allNodes.add(child);
  }

  // Build undirected adjacency for connected-component detection
  const undirAdj = {};
  for (const n of allNodes) undirAdj[n] = new Set();
  for (const { parent, child } of validEdges) {
    undirAdj[parent].add(child);
    undirAdj[child].add(parent);
  }

  // Find connected components (BFS, sorted so output is deterministic)
  const visited = new Set();
  const components = [];
  // FIX 3: track the first-seen root per component to preserve encounter order
  const componentFirstSeen = new Map(); // component index -> first node seen in input order

  // Build input-order index for nodes
  const nodeInputOrder = {};
  let orderIdx = 0;
  for (const { parent, child } of validEdges) {
    if (nodeInputOrder[parent] === undefined) nodeInputOrder[parent] = orderIdx++;
    if (nodeInputOrder[child] === undefined) nodeInputOrder[child] = orderIdx++;
  }

  // Discover components in input-encounter order
  const nodesByInputOrder = [...allNodes].sort(
    (a, b) => nodeInputOrder[a] - nodeInputOrder[b]
  );

  for (const node of nodesByInputOrder) {
    if (visited.has(node)) continue;
    const comp = [];
    const q = [node];
    while (q.length) {
      const cur = q.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      comp.push(cur);
      for (const nb of undirAdj[cur]) {
        if (!visited.has(nb)) q.push(nb);
      }
    }
    components.push(comp);
  }

  const hierarchies = [];
  let total_trees = 0;
  let total_cycles = 0;

  for (const comp of components) {
    const compSet = new Set(comp);

    // FIX 1: Build dirAdj using parentOf to correctly enforce diamond rule
    // (only add edge parent->child if parentOf[child] === parent)
    const dirAdj = {};
    for (const n of comp) dirAdj[n] = [];
    for (const { parent, child } of validEdges) {
      if (compSet.has(parent) && compSet.has(child) && parentOf[child] === parent) {
        dirAdj[parent].push(child);
      }
    }

    // Find roots: nodes that never appear as a child in this component's dirAdj
    const childrenInComp = new Set();
    for (const n of comp) {
      for (const c of dirAdj[n]) childrenInComp.add(c);
    }
    const roots = comp.filter((n) => !childrenInComp.has(n)).sort();

    const cycleDetected = hasCycle(comp, dirAdj);

    if (cycleDetected) {
      total_cycles++;
      // FIX 2: lexicographically smallest node if no natural root
      const root = roots.length ? roots[0] : [...comp].sort()[0];
      hierarchies.push({ root, tree: {}, has_cycle: true });
    } else {
      total_trees++;
      const rootNode = roots.length ? roots[0] : [...comp].sort()[0];
      const tree = { [rootNode]: buildTree(rootNode, dirAdj) };
      const depth = treeDepth(rootNode, dirAdj);
      hierarchies.push({ root: rootNode, tree, depth });
    }
  }

  // FIX 3: Do NOT re-sort hierarchies — preserve input-encounter order
  // (matches the spec example: A, X, P, G order follows input order)

  // Summary
  const nonCyclic = hierarchies.filter((h) => !h.has_cycle);
  let largest_tree_root = "";
  if (nonCyclic.length) {
    const deepest = [...nonCyclic].sort((a, b) => {
      if (b.depth !== a.depth) return b.depth - a.depth;
      return a.root.localeCompare(b.root); // tiebreaker: lex smaller root
    });
    largest_tree_root = deepest[0].root;
  }

  res.json({
    user_id: USER_ID,
    email_id: EMAIL_ID,
    college_roll_number: ROLL,
    hierarchies,
    invalid_entries,
    duplicate_edges,
    summary: {
      total_trees,
      total_cycles,
      largest_tree_root,
    },
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`BFHL API running on port ${PORT}`));