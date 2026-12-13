// config.js: the only file to edit at launch.
// While token, mining and lens are empty the site runs as the testnet simulation, exactly as before.
// Fill them in and the site goes live: Connect Wallet, real rig purchases, upgrades and claims.
export const CONFIG = {
  chainId: 1, // 1 = Ethereum mainnet, 11155111 = Sepolia
  chainName: 'Ethereum',
  // Read-only RPCs, tried in order. Put a keyed endpoint (locked to the site's domain) first for launch,
  // and keep a public one behind it as the fallback. Transactions go through the visitor's own wallet.
  rpc: ['https://ethereum-rpc.publicnode.com'],
  explorer: 'https://etherscan.io',

  // Empty until launch day: the site runs as the simulation. Fill in the real ones from the deploy.
  // (The 2026-11-30 TEST rehearsal contracts are retired: the contract gained the rig release + wallet limit.)
  token: '0x9940c2a55BbCd01404b0d7B7101D1E13ecfB3007', // $BC token address
  mining: '0x81e60EbfBDC3fb24484AB13251E9697168327f88', // BCMining address
  lens: '0xDcF040548CfC1F0ec1c91a2752495010410924Ef', // BCLens address

  // Faucet backend (BC/faucet). Empty = the faucet stays a simulation.
  faucetApi: '/faucet', // e.g. 'https://faucet.example.com', or '/faucet' when nginx proxies it on the same domain

  buyUrl: 'https://app.uniswap.org/swap?chain=mainnet&outputCurrency=0x9940c2a55BbCd01404b0d7B7101D1E13ecfB3007', // link to buy $BC, e.g. 'https://app.uniswap.org/swap?outputCurrency=<real token>'

  // WalletConnect project id: lets phones connect by QR code. Empty = browser wallets only.
  walletConnectProjectId: '', // QR pairing needs a Reown project id that allows bctoken.org; phones use the wallet-app links instead
  // The block the mining contract was deployed in. The passport, explorer and hashrate graph read events from here.
  deployBlock: 26601885, // set on launch day

  // Live market: the $BC / WBTC Uniswap V2 pool and Chainlink's BTC / USD feed on Ethereum.
  pair: '0xd160Bef4Cb98303e77284E7fa7F8749a97D32BDd',
  btcUsdFeed: '0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c',

}
