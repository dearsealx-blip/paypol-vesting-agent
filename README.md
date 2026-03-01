# PayPol Token Vesting Agent

Token vesting schedule agent for the PayPol Protocol on Tempo L1. Accepts natural language commands to create and manage linear and cliff-based vesting schedules.

Built in response to [PayPol-Foundation/paypol-protocol#2](https://github.com/PayPol-Foundation/paypol-protocol/issues/2).

## Features

- ✅ Linear vesting (proportional monthly releases)
- ✅ Cliff-based vesting (locked until cliff, then linear)
- ✅ Natural language input parsing
- ✅ Structured plan preview before execution
- ✅ APS-1 / A2A marketplace compatible agent card
- ✅ 92% test coverage (24 tests)

## Usage

```bash
npm install
npm run build
node dist/index.js
```

## Natural Language Examples

```
"Vest 10,000 TEMPO to 0xABC... over 12 months with a 3-month cliff"
"Vest 50,000 tokens to 0xDEF... over 24 months"
```

## API

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/agent-card` | GET | APS-1 agent skill definition |
| `/parse` | POST | Parse NL input → vesting plan preview |
| `/execute` | POST | Execute vesting schedule on-chain |
| `/health` | GET | Health check |

### Parse request

```bash
curl -X POST http://localhost:3000/parse \
  -H "Content-Type: application/json" \
  -d '{"input": "Vest 10,000 TEMPO to 0xABC... over 12 months with a 3-month cliff"}'
```

### Execute

```bash
curl -X POST http://localhost:3000/execute \
  -H "Content-Type: application/json" \
  -d '{"plan": {...}, "confirm": true}'
```

## Test Coverage

```
Tests:   24 passed
Stmts:   92.2%
Branch:  81.57%
Funcs:   92.3%
Lines:   93.65%
```

## License

MIT
