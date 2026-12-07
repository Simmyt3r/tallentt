// Pure authoritative 8x8 Draughts (Checkers) engine.
// Dark squares only: (row + col) % 2 === 1.
// White moves up (row decreasing, starts rows 5..7); Black moves down (row increasing, starts rows 0..2).
// Pieces: 'w', 'W' (king), 'b', 'B' (king). Mandatory captures & multi-jump chaining supported.

const FILES = 'abcdefgh'

export function initialDraughtsState() {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null))
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 !== 1) continue
      if (r < 3) board[r][c] = 'b'
      else if (r > 4) board[r][c] = 'w'
    }
  }
  return {
    board,
    turn: 'w',
    mustContinueFrom: null, // square like 'c5' if mid multi-jump
    noProgressMoves: 0,
  }
}

export function squareToCoords(sq) {
  if (typeof sq !== 'string' || !/^[a-h][1-8]$/.test(sq)) return null
  return { row: 8 - Number(sq[1]), col: FILES.indexOf(sq[0]) }
}

export function coordsToSquare(row, col) {
  if (row < 0 || row > 7 || col < 0 || col > 7) return null
  return `${FILES[col]}${8 - row}`
}

function colorOf(piece) {
  if (!piece) return null
  return piece.toLowerCase() === 'w' ? 'w' : 'b'
}

function isKing(piece) {
  return piece === 'W' || piece === 'B'
}

function moveDirections(piece) {
  if (isKing(piece)) return [[-1, -1], [-1, 1], [1, -1], [1, 1]]
  return colorOf(piece) === 'w' ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]]
}

function capturesFromSquare(board, row, col) {
  const piece = board[row][col]
  if (!piece) return []
  const myColor = colorOf(piece)
  const enemy = myColor === 'w' ? 'b' : 'w'
  const captures = []

  for (const [dr, dc] of moveDirections(piece)) {
    const midR = row + dr
    const midC = col + dc
    const landR = row + dr * 2
    const landC = col + dc * 2
    if (landR < 0 || landR > 7 || landC < 0 || landC > 7) continue
    const midPiece = board[midR][midC]
    if (midPiece && colorOf(midPiece) === enemy && !board[landR][landC]) {
      captures.push({
        fromRow: row,
        fromCol: col,
        midRow: midR,
        midCol: midC,
        toRow: landR,
        toCol: landC,
      })
    }
  }
  return captures
}

function stepsFromSquare(board, row, col) {
  const piece = board[row][col]
  if (!piece) return []
  const steps = []
  for (const [dr, dc] of moveDirections(piece)) {
    const toR = row + dr
    const toC = col + dc
    if (toR >= 0 && toR < 8 && toC >= 0 && toC < 8 && !board[toR][toC]) {
      steps.push({ fromRow: row, fromCol: col, toRow: toR, toCol: toC })
    }
  }
  return steps
}

export function legalDraughtsMoves(state, color = state.turn) {
  const board = state.board
  if (state.mustContinueFrom) {
    const c = squareToCoords(state.mustContinueFrom)
    if (!c) return []
    return capturesFromSquare(board, c.row, c.col).map((m) => ({
      from: coordsToSquare(m.fromRow, m.fromCol),
      to: coordsToSquare(m.toRow, m.toCol),
      capture: true,
    }))
  }

  const allCaptures = []
  const allSteps = []
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (colorOf(board[r][c]) !== color) continue
      for (const m of capturesFromSquare(board, r, c)) {
        allCaptures.push({
          from: coordsToSquare(m.fromRow, m.fromCol),
          to: coordsToSquare(m.toRow, m.toCol),
          capture: true,
        })
      }
      if (!allCaptures.length) {
        for (const m of stepsFromSquare(board, r, c)) {
          allSteps.push({
            from: coordsToSquare(m.fromRow, m.fromCol),
            to: coordsToSquare(m.toRow, m.toCol),
            capture: false,
          })
        }
      }
    }
  }
  return allCaptures.length ? allCaptures : allSteps
}

function countPieces(board, color) {
  let count = 0
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (colorOf(board[r][c]) === color) count++
    }
  }
  return count
}

export function applyDraughtsMove(state, { from, to }) {
  const fromC = squareToCoords(from)
  const toC = squareToCoords(to)
  if (!fromC || !toC) {
    return { valid: false, error: 'Coordinates must use algebraic squares like c3 to d4.' }
  }
  const color = state.turn
  const piece = state.board[fromC.row][fromC.col]
  if (!piece || colorOf(piece) !== color) {
    return { valid: false, error: 'Select one of your own draughts pieces.' }
  }
  if (state.mustContinueFrom && state.mustContinueFrom !== from) {
    return { valid: false, error: `Continue the multi-jump sequence with piece at ${state.mustContinueFrom}.` }
  }

  const legal = legalDraughtsMoves(state, color)
  const matching = legal.find((m) => m.from === from && m.to === to)
  if (!matching) {
    const anyCapture = legal.some((m) => m.capture)
    return {
      valid: false,
      error: anyCapture ? 'Mandatory capture is required in Draughts.' : 'Illegal draughts move.',
    }
  }

  const nextBoard = state.board.map((r) => [...r])
  nextBoard[fromC.row][fromC.col] = null
  let movedPiece = piece

  if (matching.capture) {
    const midR = (fromC.row + toC.row) / 2
    const midC = (fromC.col + toC.col) / 2
    nextBoard[midR][midC] = null
  }

  let promoted = false
  if (piece === 'w' && toC.row === 0) {
    movedPiece = 'W'
    promoted = true
  } else if (piece === 'b' && toC.row === 7) {
    movedPiece = 'B'
    promoted = true
  }
  nextBoard[toC.row][toC.col] = movedPiece

  const followUpCaptures =
    matching.capture && !promoted ? capturesFromSquare(nextBoard, toC.row, toC.col) : []
  const continuesTurn = followUpCaptures.length > 0
  const nextTurn = continuesTurn ? color : color === 'w' ? 'b' : 'w'
  const mustContinueFrom = continuesTurn ? to : null
  const noProgressMoves =
    matching.capture || !isKing(piece) ? 0 : (state.noProgressMoves || 0) + 1

  const nextState = {
    board: nextBoard,
    turn: nextTurn,
    mustContinueFrom,
    noProgressMoves,
  }

  const enemy = color === 'w' ? 'b' : 'w'
  let outcome = null
  if (!continuesTurn) {
    const enemyCount = countPieces(nextBoard, enemy)
    if (enemyCount === 0) {
      outcome = { status: 'completed', winnerColor: color, reason: 'elimination' }
    } else if (legalDraughtsMoves(nextState, enemy).length === 0) {
      outcome = { status: 'completed', winnerColor: color, reason: 'no_moves' }
    } else if (noProgressMoves >= 40) {
      outcome = { status: 'draw', winnerColor: null, reason: 'no_progress' }
    }
  }

  const notation = `${from}${matching.capture ? 'x' : '-'}${to}`
  return { valid: true, nextState, notation, outcome, continuesTurn }
}
