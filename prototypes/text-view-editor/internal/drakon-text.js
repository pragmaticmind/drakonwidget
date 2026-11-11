// Internal, DOM-free Text view logic. Also loaded directly by the browser demo.
// parse(text)           -> { model, diagnostics, info }
// toDrakonwidget(model) -> { name, params, access, items }
var DrakonText = (function () {
  "use strict";

  var KEYWORDS = {
    drakon: 1, primitive: 1, silhouette: 1, branch: 1, action: 1, question: 1, yes: 1, no: 1,
    select: 1, "case": 1, loop: 1, "goto": 1, shelf: 1,
    input: 1, output: 1, insert: 1, diagramstyle: 1
  };
  // Keywords from earlier drafts, now covered by goto @label. Flagged so they are not silently read as actions.
  var RETIRED = { join: "Write goto @name instead of join name.", repeat: "repeat … again is gone: put @name above the first step and loop back with goto @name.", again: "again is gone: loop back with goto @name." };
  var ICON_LINES = { action: 1, question: 1, select: 1, "case": 1, loop: 1, shelf: 1, input: 1, output: 1, insert: 1, note: 1, "goto": 1 };
  var END = "__end__", FALL = "__fall__", JUMP = "__jump__";

  // hint: optional lines of Text view the author can type instead (shown under the message).
  function diag(line, message, hint) { var d = { line: line, message: message }; if (hint) d.hint = hint; return d; }

  function unescapeText(s) {
    return s.replace(/\\(\\|n)/g, function (m, c) { return c === "n" ? "\n" : "\\"; });
  }

  function slug(text, fallback) {
    var s = String(text || "").toLowerCase().normalize("NFKD")
      .replace(/[^\p{L}\p{N}]+/gu, "-").split("-").filter(Boolean).slice(0, 4).join("-");
    return s || fallback;
  }

  // ---- 1. Lines -> indentation tree --------------------------------------

  function lexLine(raw, lineNo, diags) {
    var m = /^( *)(\t*)(.*?)\s*$/.exec(raw);
    var spaces = m[1].length, body = m[3];
    if (m[2].length) diags.push(diag(lineNo, "Indent with spaces, not tabs."));
    if (!body) return null;
    if (spaces % 2) diags.push(diag(lineNo, "Indent with two spaces per level (this line has " + spaces + ")."));
    var node = { line: lineNo, depth: Math.floor(spaces / 2), children: [] };

    var lab = /^@(\S+)$/.exec(body);
    if (lab) { node.kw = "@"; node.text = lab[1].toLowerCase(); return node; }

    // [duration] and ~group-id~ may trail in either order; strip each at most once.
    for (;;) {
      if (node.duration === undefined) {
        var dur = /^(.*\S)\s+\[([^\]]+)\]$/.exec(body);
        if (dur) { body = dur[1]; node.duration = dur[2].trim(); continue; }
      }
      if (node.group === undefined) {
        var grp = /^(.*\S)\s+~(\S+)~$/.exec(body);
        if (grp) { body = grp[1]; node.group = grp[2].toLowerCase(); continue; }
      }
      break;
    }

    if (body.length >= 2 && body[0] === "\"" && body[body.length - 1] === "\"") {
      node.kw = "action"; node.text = unescapeText(body.slice(1, -1)); return node;
    }
    var nm = /^note:\s*(.*)$/i.exec(body);
    if (nm) { node.kw = "note"; node.text = unescapeText(nm[1]); return node; }

    var km = /^(\S+)(?:\s+(.*))?$/.exec(body);
    var word = km[1].toLowerCase();
    if (KEYWORDS[word]) { node.kw = word; node.text = km[2] || ""; }
    else { node.kw = "action"; node.text = body; if (RETIRED[word]) node.retired = RETIRED[word]; }
    if (node.kw !== "primitive" && node.kw !== "silhouette") node.text = unescapeText(node.text);
    return node;
  }

  function buildTree(text, diags) {
    var root = { kw: "root", depth: -1, children: [], line: 0 };
    var stack = [root];
    text.split(/\r?\n/).forEach(function (raw, i) {
      var node = lexLine(raw, i + 1, diags);
      if (!node) return;
      while (stack.length > 1 && stack[stack.length - 1].depth >= node.depth) stack.pop();
      var parent = stack[stack.length - 1];
      if (node.depth > parent.depth + 1) diags.push(diag(node.line, "This line is indented deeper than the line above allows."));
      parent.children.push(node);
      stack.push(node);
    });
    // Normalize the concise form before labels, IDs and control flow are resolved.
    function expandInline(node) {
      if (node.kw === "yes" || node.kw === "no") {
        var jump = /^goto\s+(.+)$/i.exec(node.text);
        if (jump) {
          if (node.children.length) diags.push(diag(node.line, "An inline " + node.kw + " goto cannot also have indented steps. Use an indented " + node.kw + " block instead."));
          node.children = [{ kw: "goto", text: jump[1].trim(), line: node.line, depth: node.depth + 1, children: [] }];
          node.text = "";
        }
      }
      node.children.forEach(expandInline);
    }
    expandInline(root);
    return root;
  }

  function parseHeader(text) {
    var m = /^(.*?)\s*\((.*)\)\s*$/.exec(text);
    var name = m ? m[1] : text, params = m ? m[2] : "";
    name = name.trim();
    if (name.length >= 2 && name[0] === "\"" && name[name.length - 1] === "\"") name = name.slice(1, -1);
    return { name: unescapeText(name), params: unescapeText(params.trim()) };
  }

  // ---- 2. Tree -> Model ---------------------------------------------------

  function stmtsOf(nodes) { return nodes.filter(function (n) { return n.kw !== "@"; }); }
  function lastStmt(nodes) { var s = stmtsOf(nodes); return s[s.length - 1]; }
  function jumpsAway(node) { return !!node && node.kw === "goto"; }
  function labelOf(node) { var m = /^@(\S+)$/.exec(node.text.trim()); return m ? m[1].toLowerCase() : null; }

  function parse(text) {
    var diags = [];
    var root = buildTree(text, diags);
    var top = root.children;
    var hdr;

    if (!top.length) {
      diags.push(diag(1, "The text is empty. Start with primitive <name> or silhouette <name>, optionally wrapped in drakon."));
      return { model: null, diagnostics: diags, info: {} };
    }
    if (top[0].kw === "drakon") {
      top.slice(1).forEach(function (n) { diags.push(diag(n.line, "Everything must be indented under drakon.")); });
      hdr = top[0].children[0];
      top[0].children.slice(1).forEach(function (n) { diags.push(diag(n.line, "One Diagram per text: this line must be indented under the " + (hdr ? hdr.kw : "header") + " line.")); });
    } else {
      hdr = top[0];
      top.slice(1).forEach(function (n) { diags.push(diag(n.line, "One Diagram per text: this line must be indented under the " + hdr.kw + " line.")); });
    }
    if (!hdr || (hdr.kw !== "primitive" && hdr.kw !== "silhouette")) {
      diags.push(diag(hdr ? hdr.line : top[0].line, "Expected primitive <name> (<params>) or silhouette <name> (<params>)."));
      return { model: null, diagnostics: diags, info: {} };
    }

    var head = parseHeader(hdr.text);
    var kind = hdr.kw;

    // diagramstyle is a Diagram-level setting, a direct child of the header, independent of
    // branch order. Only "compact" is a recognized value today (ticket 04 point 4).
    var compact = false, compactLine = null;
    var bodyChildren = hdr.children.filter(function (n) {
      if (n.kw !== "diagramstyle") return true;
      if (n.children.length) diags.push(diag(n.line, "diagramstyle does not take indented lines."));
      var value = n.text.trim().toLowerCase();
      if (!value) diags.push(diag(n.line, "Write diagramstyle compact."));
      else if (value !== "compact") diags.push(diag(n.line, "Unknown diagram style \u201c" + n.text.trim() + "\u201d. The only supported value is compact."));
      else if (compactLine !== null) diags.push(diag(n.line, "diagramstyle is already set to compact (line " + compactLine + ")."));
      else { compact = true; compactLine = n.line; }
      return false;
    });

    var branchDefs = [];
    if (kind === "primitive") {
      bodyChildren.forEach(function (n) {
        if (n.kw === "branch") diags.push(diag(n.line, "A primitive has a single branch. Change primitive to silhouette to use branches."));
      });
      branchDefs.push({ name: "", nodes: bodyChildren.filter(function (n) { return n.kw !== "branch"; }), line: hdr.line });
    } else {
      bodyChildren.forEach(function (n) {
        if (n.kw === "branch") branchDefs.push({ name: n.text.trim(), nodes: n.children, line: n.line });
        else diags.push(diag(n.line, "Under silhouette, every line must sit inside a branch <name>."));
      });
      if (!branchDefs.length) diags.push(diag(hdr.line, "A silhouette needs at least one branch <name>."));
    }

    var ctx = {
      icons: {}, lineOf: {}, used: {}, labels: {}, branchByName: {}, jumps: [], groupMembers: {},
      diags: diags, kind: kind, exitRole: null
    };

    function newId(base) {
      var id = base, n = 2;
      while (ctx.used[id]) id = base + "-" + n++;
      ctx.used[id] = true;
      return id;
    }

    branchDefs.forEach(function (b) {
      b.id = newId("b-" + slug(b.name, "main"));
      var key = b.name.toLowerCase();
      if (ctx.branchByName[key]) diags.push(diag(b.line, "Two branches are called “" + b.name + "”."));
      else ctx.branchByName[key] = b.id;
      if (kind === "silhouette" && !b.name) diags.push(diag(b.line, "A branch needs a name."));
    });

    // Pre-pass: ids for every Icon line, labels attached to the line below them.
    function assign(nodes, bi) {
      nodes.forEach(function (n, i) {
        n.branch = bi;
        if (n.kw === "@") {
          var target = null;
          for (var j = i + 1; j < nodes.length; j++) if (nodes[j].kw !== "@") { target = nodes[j]; break; }
          if (!target) diags.push(diag(n.line, "The label @" + n.text + " must sit directly above an Icon line."));
          else if (ctx.labels[n.text]) diags.push(diag(n.line, "The label @" + n.text + " is used twice."));
          else ctx.labels[n.text] = target;
          return;
        }
        if (ICON_LINES[n.kw] && !(n.kw === "goto" && labelOf(n))) n.id = newId(n.kw === "goto" ? "to-" + slug(n.text, "branch") : slug(n.text, n.kw));
        if (n.kw === "loop") n.endId = newId(n.id + "-end");
        assign(n.children, bi);
      });
    }
    branchDefs.forEach(function (b, bi) { assign(b.nodes, bi); });

    function entryOf(node, guard) {
      guard = guard || 0;
      if (guard > 50) return null;
      var l = node.kw === "goto" && labelOf(node);
      if (l) { var t = ctx.labels[l]; return t ? entryOf(t, guard + 1) : null; }
      return node.id || null;
    }

    function put(node, icon) {
      if (node.duration) icon.duration = node.duration;
      if (node.group) {
        icon.group = node.group;
        (ctx.groupMembers[node.group] = ctx.groupMembers[node.group] || []).push({ id: node.id, branch: node.branch, line: node.line });
      }
      ctx.icons[node.id] = icon;
      ctx.lineOf[node.id] = node.line;
      return node.id;
    }

    function sub(parent, changes) { var c = Object.create(parent); for (var k in changes) c[k] = changes[k]; return c; }

    function buildSeq(nodes, next, c) {
      var stmts = stmtsOf(nodes);
      for (var i = 0; i < stmts.length - 1; i++) {
        if (jumpsAway(stmts[i])) {
          diags.push(diag(stmts[i + 1].line, "This line can never be reached: the line above jumps away."));
          stmts = stmts.slice(0, i + 1);
          break;
        }
      }
      var cur = next;
      for (var k = stmts.length - 1; k >= 0; k--) cur = buildStmt(stmts[k], cur, c);
      return cur;
    }

    function noChildren(n) {
      n.children.forEach(function (ch) { diags.push(diag(ch.line, "Only question, select, loop and branch lines can have indented lines under them.")); });
    }

    function buildStmt(n, next, c) {
      switch (n.kw) {
        case "action":
          noChildren(n);
          if (n.retired) diags.push(diag(n.line, n.retired + " (This line is read as an action.)"));
          return put(n, { type: "action", text: n.text, next: next });
        case "note":
          noChildren(n);
          return put(n, { type: "comment", text: n.text, next: next });
        case "shelf":
        case "input":
        case "output": {
          noChildren(n);
          var ci = n.text.indexOf(":");
          if (ci < 0) {
            if (n.kw === "shelf") { diags.push(diag(n.line, "Write shelf <who>: <what>.")); return put(n, { type: "shelf", text: n.text, secondaryText: "", next: next }); }
            return put(n, { type: "simple" + n.kw, text: n.text, next: next });
          }
          return put(n, { type: n.kw, secondaryText: n.text.slice(0, ci).trim(), text: n.text.slice(ci + 1).trim(), next: next });
        }
        case "insert": {
          noChildren(n);
          var parts = n.text.split("->");
          if (parts.length < 2) diags.push(diag(n.line, "Write insert <text> -> <diagram-id>."));
          var ins = { type: "insertion", text: parts[0].trim(), next: next };
          if (parts.length >= 2) ins.diagram = parts.slice(1).join("->").trim();
          return put(n, ins);
        }
        case "goto": {
          noChildren(n);
          var label = labelOf(n);
          if (label) {
            // goto @name: a join (target further down) or an arrow loop (target further up).
            // Which one is decided from the drawing after the whole graph is built.
            var lbl = ctx.labels[label];
            if (!lbl) { diags.push(diag(n.line, "There is no label @" + label + ".")); return next; }
            if (lbl.branch !== n.branch) {
              var bn = branchDefs[lbl.branch].name;
              diags.push(diag(n.line, "@" + label + " is in branch “" + bn + "”. goto @name stays within one branch; write goto " + bn + " to switch branch."));
            }
            ctx.jumps.push({ node: n, role: c.exitRole, target: entryOf(lbl) });
            return JUMP + (ctx.jumps.length - 1);
          }
          var target = ctx.branchByName[n.text.trim().toLowerCase()];
          if (ctx.kind !== "silhouette") diags.push(diag(n.line, "goto <branch> only works in a silhouette. To jump to a step, label it @name and write goto @name."));
          else if (!target) diags.push(diag(n.line, "There is no branch called “" + n.text.trim() + "”."));
          return put(n, { type: "address", branch: target || null });
        }
        case "question": {
          var blocks = [];
          n.children.forEach(function (ch) {
            if (ch.kw === "yes" || ch.kw === "no") {
              if (blocks.some(function (b) { return b.kw === ch.kw; })) diags.push(diag(ch.line, "This question already has a " + ch.kw + " block."));
              else blocks.push(ch);
              if (ch.text) diags.push(diag(ch.line, "Write " + ch.kw + " goto <branch> or " + ch.kw + " goto @label, or put the steps on their own lines, indented under " + ch.kw + "."));
            } else diags.push(diag(ch.line, "Under a question, only yes and no blocks are allowed."));
          });
          var down;
          if (blocks.length === 2) down = blocks[0].kw;
          else if (blocks.length === 1) {
            var only = blocks[0].kw, other = only === "yes" ? "no" : "yes";
            // Guard shorthand (proposed amendment 2): a lone block that never falls through goes to the side.
            down = jumpsAway(lastStmt(blocks[0].children)) ? other : only;
          } else { diags.push(diag(n.line, "A question needs a yes block, a no block, or both.")); down = "yes"; }
          var exits = {};
          ["yes", "no"].forEach(function (k) {
            var b = blocks.filter(function (x) { return x.kw === k; })[0];
            exits[k] = b ? buildSeq(b.children, next, sub(c, { exitRole: k === down ? "down" : "side" })) : next;
          });
          return put(n, { type: "question", text: n.text, yes: exits.yes, no: exits.no, down: down });
        }
        case "select": {
          var cases = [];
          n.children.forEach(function (ch) {
            if (ch.kw === "case") cases.push(ch);
            else diags.push(diag(ch.line, "Under a select, only case blocks are allowed."));
          });
          if (!cases.length) diags.push(diag(n.line, "A select needs at least one case."));
          var ids = cases.map(function (cs, i) {
            if (!stmtsOf(cs.children).length && i < cases.length - 1) diags.push(diag(cs.line, "Only the rightmost case may be empty."));
            var first = buildSeq(cs.children, next, sub(c, { exitRole: "case" }));
            put(cs, { type: "case", text: cs.text, next: first });
            return cs.id;
          });
          return put(n, { type: "select", text: n.text, cases: ids });
        }
        case "loop": {
          var body = buildSeq(n.children, n.endId, sub(c, { exitRole: null }));
          ctx.icons[n.endId] = { type: "loopend", next: next };
          ctx.lineOf[n.endId] = n.line + 0.5;
          return put(n, { type: "loopbegin", text: n.text, next: body, end: n.endId });
        }
        case "yes": case "no": diags.push(diag(n.line, n.kw + " only goes directly under a question.")); return next;
        case "case": diags.push(diag(n.line, "case only goes directly under a select.")); return next;
        case "branch": diags.push(diag(n.line, "branch only goes directly under silhouette.")); return next;
        case "diagramstyle": diags.push(diag(n.line, "diagramstyle only goes directly under silhouette or primitive.")); return next;
        default: diags.push(diag(n.line, "\u201c" + n.kw + "\u201d is not allowed here.")); return next;
      }
    }

    var branches = branchDefs.map(function (b, i) {
      var last = i === branchDefs.length - 1;
      var first = buildSeq(b.nodes, last ? END : FALL + i, sub(ctx, { exitRole: null }));
      return { id: b.id, name: b.name, first: first, _line: b.line };
    });

    // Alignment groups (ticket 04): at most one Icon per branch; two or more branches makes
    // a group active, and active groups must agree on order (a disagreement is a cycle).
    var activeGroups = {};
    Object.keys(ctx.groupMembers).forEach(function (gid) {
      var seenBranch = {}, kept = [];
      // Sort by line first: buildSeq builds statements in reverse, so put() records
      // members out of text order. Checking in text order reports the later duplicate.
      ctx.groupMembers[gid].slice().sort(function (x, y) { return x.line - y.line; }).forEach(function (m) {
        if (seenBranch[m.branch] !== undefined) {
          diags.push(diag(m.line, "Branch \u201c" + branchDefs[m.branch].name + "\u201d already has an Icon in group ~" + gid + "~. A group can have at most one Icon per branch."));
          return;
        }
        seenBranch[m.branch] = true;
        kept.push(m);
      });
      ctx.groupMembers[gid] = kept;
      if (Object.keys(seenBranch).length >= 2) activeGroups[gid] = true;
    });
    var groupOrder = {};
    branchDefs.forEach(function (b, bi) {
      var tagged = [];
      Object.keys(activeGroups).forEach(function (gid) {
        ctx.groupMembers[gid].forEach(function (m) { if (m.branch === bi) tagged.push({ gid: gid, line: m.line }); });
      });
      tagged.sort(function (x, y) { return x.line - y.line; });
      for (var i = 0; i < tagged.length; i++) {
        for (var j = i + 1; j < tagged.length; j++) {
          var a = tagged[i].gid, z = tagged[j].gid;
          var fwd = a + "\u0000" + z, rev = z + "\u0000" + a;
          if (groupOrder[rev] && groupOrder[rev] !== b.name) {
            diags.push(diag(tagged[j].line,
              "Groups ~" + a + "~ and ~" + z + "~ disagree on order: branch \u201c" + groupOrder[rev] + "\u201d has ~" + z + "~ before ~" + a + "~, but branch \u201c" + b.name + "\u201d has ~" + a + "~ before ~" + z + "~."));
          } else if (!groupOrder[fwd]) {
            groupOrder[fwd] = b.name;
          }
        }
      }
    });

    // Resolve the sentinels: continue to the next branch, reach End, or goto @name.
    var endUsed = false, fallAddress = {}, jumpEdge = {};
    function fix(v, from, key) {
      if (v === END) { endUsed = true; return "end"; }
      if (typeof v === "string" && v.indexOf(FALL) === 0) {
        var i = +v.slice(FALL.length);
        if (!fallAddress[i]) {
          var id = newId("to-" + slug(branchDefs[i + 1].name, "branch"));
          ctx.icons[id] = { type: "address", branch: branchDefs[i + 1].id };
          ctx.lineOf[id] = branchDefs[i + 1].line - 0.5;
          fallAddress[i] = id;
        }
        return fallAddress[i];
      }
      if (typeof v === "string" && v.indexOf(JUMP) === 0) {
        var j = ctx.jumps[+v.slice(JUMP.length)];
        jumpEdge[from + "|" + key] = j;
        return j.target;
      }
      return v;
    }
    Object.keys(ctx.icons).forEach(function (id) {
      var ic = ctx.icons[id];
      ["next", "yes", "no"].forEach(function (k) { if (k in ic) ic[k] = fix(ic[k], id, k); });
    });
    branches.forEach(function (b) { b.first = fix(b.first, null, "first"); });
    if (endUsed) { ctx.icons.end = { type: "end" }; ctx.lineOf.end = Infinity; }

    // A goto @name that closes a cycle goes upward in the drawing: it is an arrow loop.
    // DRAKON can only draw that from the side exit of a question (which also gives the loop a way out).
    findBackEdges(ctx.icons, branches).forEach(function (e) {
      var j = jumpEdge[e.from + "|" + e.key];
      if (!j) return;
      j.upward = true;
      if (j.role === "down") diags.push(diag(j.node.line, "This goto loops back up from the exit drawn downwards. List this exit second so the loop-back is drawn to the side."));
      else if (j.role !== "side") diags.push(loopWithoutQuestion(j, e.to));
    });

    function loopWithoutQuestion(j, to) {
      var name = labelOf(j.node), t = ctx.icons[to];
      var what = t && t.text ? "“" + t.text.split("\n")[0] + "” (line " + ctx.lineOf[to] + ")" : "line " + ctx.lineOf[to];
      var where = j.role === "case"
        ? "It sits directly in a case, and DRAKON can only draw a loop-back from the side of a question."
        : "Nothing decides when to stop, so every step from there down to here would repeat forever.";
      var pad = new Array(j.node.depth + 1).join("  ");
      return diag(j.node.line,
        "goto @" + name + " loops back to " + what + " without a question. " + where +
        " Let a question decide whether to go round again, and put the goto in its yes or no block:",
        [pad + "question Go round again?", pad + "  yes", pad + "    goto @" + name]);
    }

    // Anything no path reaches (e.g. lines after a question whose exits all jump away).
    var seen = reachable(ctx.icons, branches);
    Object.keys(ctx.icons).forEach(function (id) {
      var t = ctx.icons[id].type;
      if (!seen[id] && t !== "end" && t !== "loopend" && t !== "case") diags.push(diag(ctx.lineOf[id], "This line can never be reached: every path above it jumps away."));
    });
    // Start only at the first branch, following addresses as well as local Icon edges.
    // Keep the all-branch walk above: unreachable branches still belong in the drawing,
    // and their Icons must not each produce an unreachable-branch warning.
    var reachedBranches = {}, reachedIcons = {}, branchesById = {};
    branches.forEach(function (b) { branchesById[b.id] = b; });
    function visitBranch(id) {
      if (reachedBranches[id] || !branchesById[id]) return;
      reachedBranches[id] = true;
      visitIcon(branchesById[id].first);
    }
    function visitIcon(id) {
      if (reachedIcons[id] || !ctx.icons[id]) return;
      reachedIcons[id] = true;
      var ic = ctx.icons[id];
      if (ic.type === "address") visitBranch(ic.branch);
      else successors(ic).forEach(function (s) { visitIcon(s[1]); });
    }
    if (branches.length) visitBranch(branches[0].id);
    branches.forEach(function (b) {
      if (reachedBranches[b.id]) return;
      var warning = diag(b._line, "Branch “" + b.name + "” is never reached from the first branch.");
      warning.severity = "warning";
      diags.push(warning);
    });

    // Order icons by text line so the Model reads top to bottom.
    var icons = {};
    Object.keys(ctx.icons).sort(function (a, b) { return ctx.lineOf[a] - ctx.lineOf[b]; })
      .forEach(function (id) { icons[id] = ctx.icons[id]; });

    var alignments = Object.keys(ctx.groupMembers).filter(function (gid) { return ctx.groupMembers[gid].length; })
      .map(function (gid) {
        var members = ctx.groupMembers[gid].slice().sort(function (x, y) { return x.branch - y.branch; });
        return { id: gid, icons: members.map(function (m) { return m.id; }) };
      });

    var model = {
      schemaVersion: "0.1",
      id: slug(head.name, "diagram"),
      name: head.name,
      textFormat: "plain",
      branches: branches.map(function (b) { return { id: b.id, name: b.name, first: b.first }; }),
      icons: icons
    };
    if (head.params) model.params = head.params;
    if (compact || alignments.length) {
      model.layout = {};
      if (compact) model.layout.compact = true;
      if (alignments.length) model.layout.alignments = alignments;
    }

    diags.sort(function (a, b) { return a.line - b.line; });
    var loops = ctx.jumps.filter(function (j) { return j.upward; }).length;
    return {
      model: model, diagnostics: diags,
      info: {
        kind: kind, hasEnd: endUsed, joins: ctx.jumps.length - loops, loops: loops,
        compact: compact, alignments: alignments.length, activeAlignments: Object.keys(activeGroups).length
      }
    };
  }

  // Edges that point at an Icon still on the walk stack are loop-backs.
  function successors(ic) {
    if (!ic || ic.type === "address" || ic.type === "end") return [];
    var out = [];
    if (ic.next) out.push(["next", ic.next]);
    if (ic.yes) out.push(["yes", ic.yes]);
    if (ic.no) out.push(["no", ic.no]);
    (ic.cases || []).forEach(function (c, i) { out.push(["cases." + i, c]); });
    return out;
  }

  function reachable(icons, branches) {
    var seen = {};
    function walk(id) {
      if (!id || seen[id] || !icons[id]) return;
      seen[id] = true;
      successors(icons[id]).forEach(function (s) { walk(s[1]); });
    }
    branches.forEach(function (b) { walk(b.first); });
    return seen;
  }

  function findBackEdges(icons, branches) {
    var state = {}, back = [];
    function walk(id) {
      state[id] = 1;
      successors(icons[id]).forEach(function (s) {
        var to = s[1];
        if (!icons[to]) return;
        if (state[to] === 1) back.push({ from: id, key: s[0], to: to });
        else if (!state[to]) walk(to);
      });
      state[id] = 2;
    }
    branches.forEach(function (b) { if (b.first && icons[b.first] && !state[b.first]) walk(b.first); });
    return back;
  }

  // ---- 3. Model -> drakonwidget items ------------------------------------

  function toDrakonwidget(model) {
    var items = {}, seq = 1, dw = {}, branchDw = {}, caseTwo = {};
    function nid() { return String(seq++); }
    var primitive = model.branches.length === 1 && !model.branches[0].name;

    model.branches.forEach(function (b, i) {
      var id = nid();
      branchDw[b.id] = id;
      items[id] = primitive ? { type: "branch", branchId: 0 } : { type: "branch", branchId: i + 1, content: b.name };
    });
    var seen = reachable(model.icons, model.branches);
    Object.keys(model.icons).forEach(function (id) {
      if (model.icons[id].type !== "address" && seen[id]) dw[id] = nid();
    });

    // drakonwidget puts the arrow-loop item at the TOP of the loop: the flow from above
    // and the loop-back both point at it, and it points down to the first looped Icon.
    var loopTop = {};
    findBackEdges(model.icons, model.branches).forEach(function (e) {
      if (!loopTop[e.to]) { var a = nid(); loopTop[e.to] = a; items[a] = { type: "arrow-loop", one: dw[e.to] }; }
    });

    function link(from, key, to) {
      if (!to) return undefined;
      var t = model.icons[to];
      if (t && t.type === "address") return t.branch ? branchDw[t.branch] : undefined;
      return loopTop[to] || dw[to];
    }

    model.branches.forEach(function (b) { items[branchDw[b.id]].one = link(null, "first", b.first); });

    Object.keys(model.icons).forEach(function (id) {
      var ic = model.icons[id];
      if (ic.type === "address" || !seen[id]) return;
      var it = { type: ic.type };
      if (ic.text !== undefined) it.content = ic.text;
      if (ic.secondaryText !== undefined) it.secondary = ic.secondaryText;
      switch (ic.type) {
        case "question": {
          var downKey = ic.down === "no" ? "no" : "yes", sideKey = downKey === "yes" ? "no" : "yes";
          it.flag1 = downKey === "yes" ? 1 : 0;
          it.one = link(id, downKey, ic[downKey]);
          it.two = link(id, sideKey, ic[sideKey]);
          break;
        }
        case "select":
          it.one = ic.cases.length ? dw[ic.cases[0]] : undefined;
          ic.cases.forEach(function (c, i) { if (i + 1 < ic.cases.length) caseTwo[c] = dw[ic.cases[i + 1]]; });
          break;
        case "end":
          break;
        default:
          it.one = link(id, "next", ic.next);
      }
      if (ic.duration) {
        var d = nid();
        items[d] = { type: "duration", content: ic.duration };
        it.side = d;
      }
      items[dw[id]] = Object.assign(items[dw[id]] || {}, it);
    });
    Object.keys(caseTwo).forEach(function (c) { items[dw[c]].two = caseTwo[c]; });

    var out = { name: model.name || "Untitled", access: "read", items: items };
    if (model.params) out.params = model.params;
    return out;
  }
  return { parse: parse, toDrakonwidget: toDrakonwidget };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = DrakonText;
}
