// Pure authoritative Chess engine shared between server validation and client board hints.
// White uses uppercase ('P','N','B','R','Q','K'), Black uses lowercase ('p','n','b','r','q','k').

const FILES = 'abcdefgh'
const PROMO_PIECES = new Set(['q', 'r', 'b', 'n'])

export function initialChessState() {
  const board = [
    ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
    ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
  ]
  const state = {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    halfmoveClock: 0,
    fullmoveNumber: 1,
    positionCounts: {},
    inCheck: false,
  }
  const key = positionKey(state)
  state.positionCounts[key] = 1
  return state
}

export function squareToCoords(sq) {
  if (typeof sq !== 'string' || !/^[a-h][1-8]$/.test(sq)) return null
  const col = FILES.indexOf(sq[0])
  const row = 8 - Number(sq[1])
  return { row, col }
}

export function coordsToSquare(row, col) {
  if (row < 0 || row > 7 || col < 0 || col > 7) return null
  return `${FILES[col]}${8 - row}`
}

function pieceColor(piece) {
  if (!piece) return null
  return piece === piece.toUpperCase() ? 'w' : 'b'
}

function cloneBoard(board) {
  return board.map((r) => [...r])
}

function positionKey(state) {
  const rows = state.board.map((r) => r.map((c) => c || '.').join('')).join('/')
  const castling =
    (state.castling.wK ? 'K' : '') +
    (state.castling.wQ ? 'Q' : '') +
    (state.castling.bK ? 'k' : '') +
    (state.castling.bQ ? 'q' : '')
  return `${rows}:${state.turn}:${castling || '-'}:${state.enPassant || '-'}`
}

function isSquareAttacked(board, targetRow, targetCol, attackerColor) {
  const pawnRow = attackerColor === 'w' ? targetRow + 1 : targetRow - 1
  const pawnPiece = attackerColor === 'w' ? 'P' : 'p'
  for (const dc of [-1, 1]) {
    const c = targetCol + dc
    if (pawnRow >= 0 && pawnRow < 8 && c >= 0 && c < 8 && board[pawnRow][c] === pawnPiece) {
      return true
    }
  }

  const knightPiece = attackerColor === 'w' ? 'N' : 'n'
  const knightDeltas = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ]
  for (const [dr, dc] of knightDeltas) {
    const r = targetRow + dr
    const c = targetCol + dc
    if (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r][c] === knightPiece) return true
  }

  const kingPiece = attackerColor === 'w' ? 'K' : 'k'
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue
      const r = targetRow + dr
      const c = targetCol + dc
      if (r >= 0 && r < 8 && c >= 0 && c < 8 && board[r][c] === kingPiece) return true
    }
  }

  const queenPiece = attackerColor === 'w' ? 'Q' : 'q'
  const rookPiece = attackerColor === 'w' ? 'R' : 'r'
  const bishopPiece = attackerColor === 'w' ? 'B' : 'b'

  const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]]
  for (const [dr, dc] of orthoDirs) {
    let r = targetRow + dr
    let c = targetCol + dc
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c]
      if (p) {
        if (p === rookPiece || p === queenPiece) return true
        break
      }
      r += dr
      c += dc
    }
  }

  const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]]
  for (const [dr, dc] of diagDirs) {
    let r = targetRow + dr
    let c = targetCol + dc
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = board[r][c]
      if (p) {
        if (p === bishopPiece || p === queenPiece) return true
        break
      }
      r += dr
      c += dc
    }
  }

  return false
}

function findKing(board, color) {
  const king = color === 'w' ? 'K' : 'k'
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === king) return { row: r, col: c }
    }
  }
  return null
}

export function isKingInCheck(board, color) {
  const kingPos = findKing(board, color)
  if (!kingPos) return false
  return isSquareAttacked(board, kingPos.row, kingPos.col, color === 'w' ? 'b' : 'w')
}

function pseudoMovesForSquare(state, row, col) {
  const board = state.board
  const piece = board[row][col]
  if (!piece) return []
  const color = pieceColor(piece)
  const enemy = color === 'w' ? 'b' : 'w'
  const type = piece.toLowerCase()
  const moves = []

  if (type === 'p') {
    const dir = color === 'w' ? -1 : 1
    const startRow = color === 'w' ? 6 : 1
    const promoRow = color === 'w' ? 0 : 7
    const r1 = row + dir
    if (r1 >= 0 && r1 < 8 && !board[r1][col]) {
      if (r1 === promoRow) {
        for (const promo of PROMO_PIECES) moves.push({ fromRow: row, fromCol: col, toRow: r1, toCol: col, promotion: promo })
      } else {
        moves.push({ fromRow: row, fromCol: col, toRow: r1, toCol: col })
        const r2 = row + dir * 2
        if (row === startRow && !board[r2][col]) {
          moves.push({ fromRow: row, fromCol: col, toRow: r2, toCol: col, pawnDouble: true })
        }
      }
    }
    for (const dc of [-1, 1]) {
      const c = col + dc
      if (r1 < 0 || r1 >= 8 || c < 0 || c >= 8) continue
      const target = board[r1][c]
      if (target && pieceColor(target) === enemy) {
        if (r1 === promoRow) {
          for (const promo of PROMO_PIECES) moves.push({ fromRow: row, fromCol: col, toRow: r1, toCol: c, promotion: promo })
        } else {
          moves.push({ fromRow: row, fromCol: col, toRow: r1, toCol: c })
        }
      } else if (state.enPassant && state.enPassant === coordsToSquare(r1, c)) {
        moves.push({ fromRow: row, fromCol: col, toRow: r1, toCol: c, enPassantCapture: true })
      }
    }
  } else if (type === 'n') {
    const deltas = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]
    for (const [dr, dc] of deltas) {
      const r = row + dr
      const c = col + dc
      if (r >= 0 && r < 8 && c >= 0 && c < 8 && pieceColor(board[r][c]) !== color) {
        moves.push({ fromRow: row, fromCol: col, toRow: r, toCol: c })
      }
    }
  } else if (type === 'b' || type === 'r' || type === 'q') {
    const dirs = []
    if (type === 'b' || type === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1])
    if (type === 'r' || type === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1])
    for (const [dr, dc] of dirs) {
      let r = row + dr
      let c = col + dc
      while (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const target = board[r][c]
        if (!target) {
          moves.push({ fromRow: row, fromCol: col, toRow: r, toCol: c })
        } else {
          if (pieceColor(target) === enemy) {
            moves.push({ fromRow: row, fromCol: col, toRow: r, toCol: c })
          }
          break
        }
        r += dr
        c += dc
      }
    }
  } else if (type === 'k') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue
        const r = row + dr
        const c = col + dc
        if (r >= 0 && r < 8 && c >= 0 && c < 8 && pieceColor(board[r][c]) !== color) {
          moves.push({ fromRow: row, fromCol: col, toRow: r, toCol: c })
        }
      }
    }
    // Castling
    const homeRow = color === 'w' ? 7 : 0
    if (row === homeRow && col === 4 && !isSquareAttacked(board, homeRow, 4, enemy)) {
      if ((color === 'w' ? state.castling.wK : state.castling.bK) &&
          !board[homeRow][5] && !board[homeRow][6] &&
          board[homeRow][7] === (color === 'w' ? 'R' : 'r') &&
          !isSquareAttacked(board, homeRow, 5, enemy) &&
          !isSquareAttacked(board, homeRow, 6, enemy)) {
        moves.push({ fromRow: homeRow, fromCol: 4, toRow: homeRow, toCol: 6, castle: 'K' })
      }
      if ((color === 'w' ? state.castling.wQ : state.castling.bQ) &&
          !board[homeRow][3] && !board[homeRow][2] && !board[homeRow][1] &&
          board[homeRow][0] === (color === 'w' ? 'R' : 'r') &&
          !isSquareAttacked(board, homeRow, 3, enemy) &&
          !isSquareAttacked(board, homeRow, 2, enemy)) {
        moves.push({ fromRow: homeRow, fromCol: 4, toRow: homeRow, toCol: 2, castle: 'Q' })
      }
    }
  }
  return moves
}

function executeCandidate(state, move) {
  const nextBoard = cloneBoard(state.board)
  const piece = nextBoard[move.fromRow][move.fromCol]
  const color = pieceColor(piece)
  const captured = nextBoard[move.toRow][move.toCol]

  nextBoard[move.fromRow][move.fromCol] = null
  if (move.enPassantCapture) {
    nextBoard[move.fromRow][move.toCol] = null
  }
  if (move.promotion) {
    nextBoard[move.toRow][move.toCol] = color === 'w' ? move.promotion.toUpperCase() : move.promotion.toLowerCase()
  } else {
    nextBoard[move.toRow][move.toCol] = piece
  }
  if (move.castle === 'K') {
    nextBoard[move.fromRow][5] = nextBoard[move.fromRow][7]
    nextBoard[move.fromRow][7] = null
  } else if (move.castle === 'Q') {
    nextBoard[move.fromRow][3] = nextBoard[move.fromRow][0]
    nextBoard[move.fromRow][0] = null
  }

  return { nextBoard, piece, captured, color }
}

export function legalChessMoves(state, color = state.turn) {
  const legal = []
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (pieceColor(state.board[r][c]) !== color) continue
      const pseudo = pseudoMovesForSquare(state, r, c)
      for (const m of pseudo) {
        const { nextBoard } = executeCandidate(state, m)
        if (!isKingInCheck(nextBoard, color)) {
          legal.push({
            from: coordsToSquare(m.fromRow, m.fromCol),
            to: coordsToSquare(m.toRow, m.toCol),
            ...(m.promotion ? { promotion: m.promotion } : {}),
            ...(m.castle ? { castle: m.castle } : {}),
          })
        }
      }
    }
  }
  return legal
}

function hasInsufficientMaterial(board) {
  const minor = []
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c]
      if (!p) continue
      const t = p.toLowerCase()
      if (t === 'k') continue
      if (t === 'p' || t === 'r' || t === 'q') return false
      minor.push({ type: t, squareColor: (r + c) % 2 })
    }
  }
  if (minor.length <= 1) return true
  if (minor.length === 2 && minor[0].type === 'b' && minor[1].type === 'b') {
    return minor[0].squareColor === minor[1].squareColor
  }
  return false
}

export function applyChessMove(state, { from, to, promotion }) {
  const fromCoords = squareToCoords(from)
  const toCoords = squareToCoords(to)
  if (!fromCoords || !toCoords) {
    return { valid: false, error: 'Coordinates must use algebraic squares like e2 to e4.' }
  }
  const color = state.turn
  const piece = state.board[fromCoords.row][fromCoords.col]
  if (!piece || pieceColor(piece) !== color) {
    return { valid: false, error: 'Select one of your own pieces to move.' }
  }

  const pseudo = pseudoMovesForSquare(state, fromCoords.row, fromCoords.col)
  const requestedPromo = promotion ? String(promotion).toLowerCase() : undefined
  const candidates = pseudo.filter((m) => m.toRow === toCoords.row && m.toCol === toCoords.col)
  if (!candidates.length) {
    return { valid: false, error: 'Illegal chess move.' }
  }

  let chosen = candidates[0]
  if (chosen.promotion) {
    const promo = requestedPromo || 'q'
    if (!PROMO_PIECES.has(promo)) {
      return { valid: false, error: 'Choose promotion piece q, r, b, or n.' }
    }
    chosen = candidates.find((m) => m.promotion === promo) || chosen
  }

  const { nextBoard, captured } = executeCandidate(state, chosen)
  if (isKingInCheck(nextBoard, color)) {
    return { valid: false, error: 'Move leaves your King in check.' }
  }

  const nextCastling = { ...state.castling }
  if (piece === 'K') { nextCastling.wK = false; nextCastling.wQ = false }
  if (piece === 'k') { nextCastling.bK = false; nextCastling.bQ = false }
  if (piece === 'R' && fromCoords.row === 7 && fromCoords.col === 7) nextCastling.wK = false
  if (piece === 'R' && fromCoords.row === 7 && fromCoords.col === 0) nextCastling.wQ = false
  if (piece === 'r' && fromCoords.row === 0 && fromCoords.col === 7) nextCastling.bK = false
  if (piece === 'r' && fromCoords.row === 0 && fromCoords.col === 0) nextCastling.bQ = false
  if (toCoords.row === 7 && toCoords.col === 7) nextCastling.wK = false
  if (toCoords.row === 7 && toCoords.col === 0) nextCastling.wQ = false
  if (toCoords.row === 0 && toCoords.col === 7) nextCastling.bK = false
  if (toCoords.row === 0 && toCoords.col === 0) nextCastling.bQ = false

  const nextEnPassant = chosen.pawnDouble
    ? coordsToSquare((fromCoords.row + toCoords.row) / 2, fromCoords.col)
    : null
  const isPawnMove = piece.toLowerCase() === 'p'
  const isCapture = Boolean(captured || chosen.enPassantCapture)
  const halfmoveClock = isPawnMove || isCapture ? 0 : state.halfmoveClock + 1
  const nextTurn = color === 'w' ? 'b' : 'w'
  const fullmoveNumber = color === 'b' ? state.fullmoveNumber + 1 : state.fullmoveNumber

  const nextState = {
    board: nextBoard,
    turn: nextTurn,
    castling: nextCastling,
    enPassant: nextEnPassant,
    halfmoveClock,
    fullmoveNumber,
    positionCounts: { ...(state.positionCounts || {}) },
    inCheck: isKingInCheck(nextBoard, nextTurn),
  }

  const key = positionKey(nextState)
  nextState.positionCounts[key] = (nextState.positionCounts[key] || 0) + 1

  const opponentLegal = legalChessMoves(nextState, nextTurn)
  let outcome = null
  if (opponentLegal.length === 0) {
    if (nextState.inCheck) {
      outcome = { status: 'completed', winnerColor: color, reason: 'checkmate' }
    } else {
      outcome = { status: 'draw', winnerColor: null, reason: 'stalemate' }
    }
  } else if (hasInsufficientMaterial(nextBoard)) {
    outcome = { status: 'draw', winnerColor: null, reason: 'insufficient_material' }
  } else if (halfmoveClock >= 100) {
    outcome = { status: 'draw', winnerColor: null, reason: 'fifty_move_rule' }
  } else if (nextState.positionCounts[key] >= 3) {
    outcome = { status: 'draw', winnerColor: null, reason: 'threefold_repetition' }
  }

  const notation =
    chosen.castle === 'K'
      ? 'O-O'
      : chosen.castle === 'Q'
        ? 'O-O-O'
        : `${from}-${to}${chosen.promotion ? '=' + chosen.promotion.toUpperCase() : ''}${
            outcome?.reason === 'checkmate' ? '#' : nextState.inCheck ? '+' : ''
          }`

  return { valid: true, nextState, notation, outcome }
}
