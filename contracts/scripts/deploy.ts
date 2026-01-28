import { fileURLToPath } from "url";
import * as path from "path";
import * as fs from "fs";

import { network } from "hardhat";

const { viem } = await network.connect({
  network: "sepolia",
});

// const publicClient = await viem.getPublicClient();
// const [senderClient] = await viem.getWalletClients();

const counter = await viem.deployContract("Multisig");

fs.writeFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
     "../../client/artifacts/multisig.json"
  ), 
  JSON.stringify(
    {
      address: counter.address,
      abi: counter.abi
    }, 
    null, 2
  )
);