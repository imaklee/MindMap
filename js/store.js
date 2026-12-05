const Store = (() => {
  const state = {
    nodes: [],
    edges: [],
    view: { x: 0, y: 0, zoom: 1 },
    selection: { nodes: new Set(), edges: new Set() },
    meta: { title: '未命名', createdAt: '', updatedAt: '' },
    settings: { grid: 20, snap: true, edgeStyle: 'bezier' }
  };

  const PALETTE = [
    '#3d8bfd', '#26c6da', '#4caf50', '#ff9800',
    '#9c27b0', '#ef5350', '#78909c', '#ffd54f'
  ];

  let undoStack = [];
  let redoStack = [];
  const MAX_HISTORY = 80;
  let pending = null;
  const listeners = [];

  function onChange(fn) { listeners.push(fn); }
  function emit(reason) {
    for (const fn of listeners) fn(reason || 'data');
  }

  function snapshot() {
    return JSON.stringify({
      nodes: state.nodes,
      edges: state.edges,
      meta: state.meta
    });
  }
  function restore(json) {
    const d = JSON.parse(json);
    state.nodes = d.nodes || [];
    state.edges = d.edges || [];
    state.meta = d.meta || state.meta;
    // 撤销后保留仍然存在的选中项，避免每次撤销都丢失选中态
    const nodeIds = new Set(state.nodes.map(n => n.id));
    const edgeIds = new Set(state.edges.map(e => e.id));
    state.selection.nodes = new Set([...state.selection.nodes].filter(id => nodeIds.has(id)));
    state.selection.edges = new Set([...state.selection.edges].filter(id => edgeIds.has(id)));
    emit('restore');
  }

  function begin() { pending = snapshot(); }
  function commit(reason) {
    if (pending !== null) {
      const now = snapshot();
      if (now !== pending) {
        undoStack.push(pending);
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack.length = 0;
      }
      pending = null;
    }
    emit(reason || 'data');
  }
  function cancel() { pending = null; }
  function transact(fn) { begin(); fn(); commit(); }

  function undo() {
    if (!undoStack.length) return false;
    redoStack.push(snapshot());
    restore(undoStack.pop());
    return true;
  }
  function redo() {
    if (!redoStack.length) return false;
    undoStack.push(snapshot());
    restore(redoStack.pop());
    return true;
  }
  function canUndo() { return undoStack.length > 0; }
  function canRedo() { return redoStack.length > 0; }

  // ---------- 节点 ----------
  function getNode(id) {
    return state.nodes.find(n => n.id === id) || null;
  }
  function getEdge(id) {
    return state.edges.find(e => e.id === id) || null;
  }

  function classHeight(node) {
    const headerH = node.data && node.data.stereotype ? 44 : 32;
    const a = (node.data.attributes || []).length;
    const m = (node.data.methods || []).length;
    let h = headerH;
    if (a) h += 8 + a * 20;
    if (m) h += 8 + m * 20;
    if (!a && !m) h += 24;
    return Math.max(h, 64);
  }

  // ---------- 文本排版尺寸（高度由内容决定） ----------
  const TEXT_PAD_X = 12;
  const TEXT_PAD_Y = 12;
  const TEXT_LINE_H = 20;
  const NODE_MIN_H = 44;
  const COMMENT_HEADER_H = 26;
  const COMMENT_PAD = 10;
  const COMMENT_LINE_H = 18;
  const COMMENT_MIN_H = 90;

  // 右侧预留折叠按钮的位置，宽度恒定，避免加子节点时文字重排
  function textWidth(node) {
    return Math.max(48, node.w - TEXT_PAD_X * 2 - 14);
  }
  function topicLines(node) {
    return Utils.wrap(node.title || '未命名', textWidth(node), Utils.FONT_NODE);
  }
  function commentLines(node) {
    const t = (node.data && node.data.text) || '';
    if (!t) return [];
    return Utils.wrap(t, Math.max(48, node.w - COMMENT_PAD * 2), Utils.FONT_COMMENT);
  }
  function autoHeight(node) {
    if (node.type === 'class') return classHeight(node);
    if (node.type === 'comment') {
      const n = commentLines(node).length;
      return Math.max(COMMENT_MIN_H, COMMENT_HEADER_H + COMMENT_PAD * 2 + n * COMMENT_LINE_H);
    }
    const n = Math.max(1, topicLines(node).length);
    return Math.max(NODE_MIN_H, n * TEXT_LINE_H + TEXT_PAD_Y * 2);
  }

  function createNode(type, x, y, extra) {
    const base = {
      id: Utils.uid('n'),
      type: type,
      x: Math.round(x),
      y: Math.round(y),
      w: 180,
      h: 48,
      title: '',
      color: '#3d8bfd',
      collapsed: false,
      data: {}
    };
    if (type === 'topic') {
      base.w = 200; base.title = '中心主题'; base.color = '#ff9800';
    } else if (type === 'branch') {
      base.w = 168; base.title = '分支'; base.color = '#26c6da';
    } else if (type === 'class') {
      base.w = 240; base.title = 'ClassName'; base.color = '#3d8bfd';
      base.data = { stereotype: '', attributes: [], methods: [] };
    } else if (type === 'comment') {
      base.w = 280; base.title = '注释'; base.color = '#9c27b0';
      base.data = { text: '' };
    }
    Object.assign(base, extra || {});
    base.h = autoHeight(base);
    return base;
  }

  function addNode(node) {
    state.nodes.push(node);
    return node;
  }
  function addNodeAtFront(node) {
    state.nodes.unshift(node);
    return node;
  }
  function removeNodes(ids) {
    const set = new Set(ids);
    state.nodes = state.nodes.filter(n => !set.has(n.id));
    state.edges = state.edges.filter(
      e => !set.has(e.from.node) && !set.has(e.to.node)
    );
    ids.forEach(id => state.selection.nodes.delete(id));
  }
  function updateNodeSize(node) {
    node.h = autoHeight(node);
  }

  // ---------- 连线 ----------
  function createEdge(from, to, kind, label) {
    return {
      id: Utils.uid('e'),
      from: { node: from.node, port: from.port || 'auto' },
      to: { node: to.node, port: to.port || 'auto' },
      kind: kind || 'association',
      label: label || '',
      style: {}
    };
  }
  function addEdge(edge) { state.edges.push(edge); return edge; }
  function removeEdges(ids) {
    const set = new Set(ids);
    state.edges = state.edges.filter(e => !set.has(e.id));
    ids.forEach(id => state.selection.edges.delete(id));
  }
  function childEdges(nodeId) {
    return state.edges.filter(e => e.from.node === nodeId && e.to.node !== nodeId);
  }
  function hasChildren(nodeId) { return childEdges(nodeId).length > 0; }

  // ---------- 选择 ----------
  function clearSelection() {
    state.selection.nodes.clear();
    state.selection.edges.clear();
    emit('selection');
  }
  function selectOnlyNode(id) {
    state.selection.nodes.clear();
    state.selection.edges.clear();
    if (id) state.selection.nodes.add(id);
    emit('selection');
  }
  function selectOnlyEdge(id) {
    state.selection.nodes.clear();
    state.selection.edges.clear();
    if (id) state.selection.edges.add(id);
    emit('selection');
  }
  function toggleSelectNode(id) {
    if (state.selection.nodes.has(id)) state.selection.nodes.delete(id);
    else { state.selection.nodes.add(id); state.selection.edges.clear(); }
    emit('selection');
  }
  function toggleSelectEdge(id) {
    if (state.selection.edges.has(id)) state.selection.edges.delete(id);
    else { state.selection.edges.add(id); state.selection.nodes.clear(); }
    emit('selection');
  }
  function setSelectionNodes(ids) {
    state.selection.nodes = new Set(ids);
    state.selection.edges.clear();
    emit('selection');
  }
  function addSelectionNodes(ids) {
    ids.forEach(id => state.selection.nodes.add(id));
    emit('selection');
  }
  function selectedNodes() {
    return [...state.selection.nodes].map(getNode).filter(Boolean);
  }
  function selectedEdges() {
    return [...state.selection.edges].map(getEdge).filter(Boolean);
  }

  // ---------- 视图 ----------
  function setView(x, y, zoom) {
    state.view.x = x;
    state.view.y = y;
    if (zoom != null) state.view.zoom = Utils.clamp(zoom, 0.1, 4);
    emit('view');
  }
  function zoomAt(screenX, screenY, factor) {
    const v = state.view;
    const newZoom = Utils.clamp(v.zoom * factor, 0.1, 4);
    if (newZoom === v.zoom) return;
    const wx = (screenX - v.x) / v.zoom;
    const wy = (screenY - v.y) / v.zoom;
    v.zoom = newZoom;
    v.x = screenX - wx * newZoom;
    v.y = screenY - wy * newZoom;
    emit('view');
  }

  // ---------- 序列化 ----------
  function serialize() {
    return {
      format: 'uml-mindmap',
      version: '1.0',
      meta: {
        title: state.meta.title || '未命名',
        createdAt: state.meta.createdAt || Utils.nowISO(),
        updatedAt: Utils.nowISO()
      },
      view: {
        x: Math.round(state.view.x),
        y: Math.round(state.view.y),
        zoom: +state.view.zoom.toFixed(3),
        grid: state.settings.grid,
        theme: 'dark'
      },
      settings: {
        grid: state.settings.grid,
        snap: state.settings.snap,
        edgeStyle: state.settings.edgeStyle
      },
      nodes: state.nodes.map(n => ({
        id: n.id,
        type: n.type,
        x: Math.round(n.x),
        y: Math.round(n.y),
        w: Math.round(n.w),
        h: Math.round(n.h),
        title: n.title,
        color: n.color,
        collapsed: !!n.collapsed,
        data: Utils.deepClone(n.data || {})
      })),
      edges: state.edges.map(e => ({
        id: e.id,
        from: { node: e.from.node, port: e.from.port || 'auto' },
        to: { node: e.to.node, port: e.to.port || 'auto' },
        kind: e.kind || 'association',
        label: e.label || '',
        style: e.style || {}
      }))
    };
  }

  function normalizeNode(n) {
    const base = {
      id: n.id || Utils.uid('n'),
      type: n.type || 'topic',
      x: Number(n.x) || 0,
      y: Number(n.y) || 0,
      w: Number(n.w) || 180,
      h: Number(n.h) || 48,
      title: n.title != null ? String(n.title) : '',
      color: n.color || '#3d8bfd',
      collapsed: !!n.collapsed,
      data: (n.data && typeof n.data === 'object') ? n.data : {}
    };
    if (base.type === 'class') {
      if (!Array.isArray(base.data.attributes)) base.data.attributes = [];
      if (!Array.isArray(base.data.methods)) base.data.methods = [];
      if (base.data.stereotype == null) base.data.stereotype = '';
    }
    if (base.type === 'comment') {
      if (typeof base.data.text !== 'string') base.data.text = '';
    }
    base.h = autoHeight(base);
    return base;
  }

  function load(data) {
    state.nodes = (data.nodes || []).map(normalizeNode);
    state.edges = (data.edges || []).map(e => ({
      id: e.id || Utils.uid('e'),
      from: {
        node: e.from && e.from.node,
        port: (e.from && e.from.port) || 'auto'
      },
      to: {
        node: e.to && e.to.node,
        port: (e.to && e.to.port) || 'auto'
      },
      kind: e.kind || 'association',
      label: e.label || '',
      style: e.style || {}
    })).filter(e => e.from.node && e.to.node);
    state.meta = Object.assign(
      { title: '未命名', createdAt: '', updatedAt: '' },
      data.meta || {}
    );
    if (data.view) {
      state.view.x = Number(data.view.x) || 0;
      state.view.y = Number(data.view.y) || 0;
      state.view.zoom = Utils.clamp(Number(data.view.zoom) || 1, 0.1, 4);
    }
    if (data.settings) {
      if (Number(data.settings.grid) > 0) state.settings.grid = Number(data.settings.grid);
      if (typeof data.settings.snap === 'boolean') state.settings.snap = data.settings.snap;
      if (data.settings.edgeStyle) state.settings.edgeStyle = data.settings.edgeStyle;
    }
    state.selection.nodes.clear();
    state.selection.edges.clear();
    undoStack = [];
    redoStack = [];
    emit('restore');
  }

  function reset() {
    state.nodes = [];
    state.edges = [];
    state.meta = { title: '未命名', createdAt: Utils.nowISO(), updatedAt: '' };
    state.selection.nodes.clear();
    state.selection.edges.clear();
    state.view = { x: 0, y: 0, zoom: 1 };
    undoStack = [];
    redoStack = [];
    emit('restore');
  }

  // 示例文档：首次启动与「新建」共用
  function createWelcome() {
    transact(() => {
      const root = createNode('topic', 120, 260, { title: '系统设计' });
      addNode(root);

      const b1 = createNode('branch', 420, 160, { title: '用户模块', color: '#26c6da' });
      const b2 = createNode('branch', 420, 260, { title: '订单模块', color: '#4caf50' });
      const b3 = createNode('branch', 420, 360, { title: '支付模块', color: '#9c27b0' });
      addNode(b1); addNode(b2); addNode(b3);

      addEdge(createEdge({ node: root.id, port: 'right' }, { node: b1.id, port: 'left' }, 'branch'));
      addEdge(createEdge({ node: root.id, port: 'right' }, { node: b2.id, port: 'left' }, 'branch'));
      addEdge(createEdge({ node: root.id, port: 'right' }, { node: b3.id, port: 'left' }, 'branch'));

      const c1 = createNode('class', 760, 130, {
        title: 'UserService',
        color: '#3d8bfd',
        data: {
          stereotype: 'interface',
          attributes: [
            { vis: '-', name: 'repo', type: 'UserRepo' }
          ],
          methods: [
            { vis: '+', name: 'findById', params: 'id: String', ret: 'User' },
            { vis: '+', name: 'save', params: 'u: User', ret: 'void' }
          ]
        }
      });
      updateNodeSize(c1);
      addNode(c1);
      addEdge(createEdge({ node: b1.id, port: 'right' }, { node: c1.id, port: 'left' }, 'association'));

      const note = createNode('comment', 120, 420, {
        title: '快捷键',
        data: {
          text: 'Tab 建子节点\nEnter 编辑标题\n双击注释框正文可编辑\n空格 + 拖拽 平移\n右键拖拽 平移 / 菜单'
        }
      });
      updateNodeSize(note);
      addNodeAtFront(note);

      state.selection.nodes.clear();
      state.selection.edges.clear();
    });
  }

  return {
    state, PALETTE,
    TEXT_LINE_H, TEXT_PAD_Y, COMMENT_HEADER_H, COMMENT_PAD, COMMENT_LINE_H,
    onChange, emit, begin, commit, cancel, transact,
    undo, redo, canUndo, canRedo,
    getNode, getEdge, classHeight, autoHeight, topicLines, commentLines,
    createNode, addNode, addNodeAtFront, removeNodes, updateNodeSize,
    createEdge, addEdge, removeEdges, childEdges, hasChildren,
    clearSelection, selectOnlyNode, selectOnlyEdge,
    toggleSelectNode, toggleSelectEdge, setSelectionNodes, addSelectionNodes,
    selectedNodes, selectedEdges,
    setView, zoomAt,
    serialize, load, reset, createWelcome
  };
})();