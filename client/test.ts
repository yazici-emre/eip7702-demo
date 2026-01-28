import dotenv from 'dotenv'
dotenv.config()

import { fileURLToPath } from "url";
import * as path from "path";
import * as fs from "fs";

import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { 
    createPublicClient, 
    createWalletClient, 
    http, 
    parseEther, 
    formatEther, 
    keccak256, 
    encodePacked, 
    type Hex,
    parseEventLogs,
    BaseError,
} from 'viem'

const alice = privateKeyToAccount(`0x${process.env.ALICE_PRIVATE_KEY}` as Hex);
const bob = privateKeyToAccount(`0x${process.env.BOB_PRIVATE_KEY}` as Hex);
const charlie = privateKeyToAccount(`0x${process.env.CHARLIE_PRIVATE_KEY}` as Hex);

const rpc = createPublicClient({
    transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY!}`),
    chain: sepolia,
});

const relay = createWalletClient({
  account: privateKeyToAccount(`0x${process.env.SPONSOR_PRIVATE_KEY}` as Hex),
  transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY!}`),
  chain: sepolia
})

const aliceClient = createWalletClient({
  account: alice,
  transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY!}`),
  chain: sepolia
})

const artifact = JSON.parse(fs.readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
     "./artifacts/multisig.json"
  ), 'utf8' 
));

console.log("Public Addresses: ####################################")
console.log("> Alice:   ", alice.address);
console.log("> Bob:     ", bob.address);
console.log("> Charlie: ", charlie.address);
console.log("######################################################")

async function setup () : Promise<void> {
    // We let to set the code of the Alice's EOA
    // Offchain işlem nonce değişmez
    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1, // !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
    });
    
    try {    
        const txHash = await aliceClient.writeContract({
            address: alice.address, // Address of contract instance and it same as alice's address
            abi: artifact.abi,
            functionName: 'setup',
            args: [[alice.address, bob.address, charlie.address], BigInt(2)],
            authorizationList: [authorization],
            chain: rpc.chain,
        });

        console.log(`Setup Tx Hash: ${txHash}`);
        const logs = (await rpc.waitForTransactionReceipt({ hash: txHash })).logs;
        console.log(parseEventLogs({
            abi: artifact.abi,
            logs: logs,
        }))
    } catch (error) {
        if (error instanceof BaseError) {
            console.log("Error:", error.shortMessage);
        }
    }
}

async function getInternalNonce () : Promise<bigint> {
    // Kontrattan nonce'u oku (Alice'in EOA'sından okuyoruz!)
    // Dikkat: implementation kodunu okumak için 'call' yaparken state override veya 
    // yetkilendirilmiş bir bağlam gerekebilir, ama basit okuma için 
    // publicClient.readContract şu an Alice'in kodunu 'boş' görebilir (kalıcı olmadığı için).
    // EIP-7702'de 'view' fonksiyonları biraz trickydir.
    // Demo için nonce'un 0 olduğunu biliyoruz.
    // const nonce: bigint = BigInt(0); // !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
    // return nonce;

    // We let to set the code of the Alice's EOA
    // Offchain işlem nonce değişmez
    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1, // !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
    });
    
    const nonce = await rpc.readContract({
        address: alice.address, // Address of contract instance and it same as alice's address
        abi: artifact.abi,
        functionName: 'nonce',
        args: [],
        authorizationList: [authorization],
    }) as bigint;

    return nonce;
}

async function execute (to: Hex, value: bigint, data: Hex) : Promise<void> {
    const nonce = await getInternalNonce();

    // keccak256(abi.encodePacked(chainid, address, target, value, keccak256(data), nonce))
    const domainSeparator = encodePacked(
        ['uint256', 'address', 'address', 'uint256', 'bytes32', 'uint256'],
        [
            BigInt(rpc.chain.id),
            alice.address, // Address(this) Alice'tir!
            to,
            value,
            keccak256(data),
            nonce
        ]
    );

    const txHashToSign = keccak256(domainSeparator);
    // console.log(`txHashToSign: ${txHashToSign}`);

    // All owners sign this offchain
    const sig1 = await alice.signMessage({message: { raw: txHashToSign }});
    const sig2 = await bob.signMessage({message: { raw: txHashToSign }});
    const sig3 = await charlie.signMessage({message: { raw: txHashToSign }});

    // İmzaları Sıralama (Solidity kontratı sıralı ister!)
    // Ecrecover ile adresleri çıkarıp sıralamak gerekir, ama burada basitçe
    // imzalayanların adreslerini bildiğimiz için adres sırasına göre dizileri ayarlıyoruz.
    const signatures: Hex[] = [
        { address: alice.address, signature: sig1 },
        { address: bob.address, signature: sig2 },
        { address: charlie.address, signature: sig3 }
    ].sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase())).map(p => p.signature);

    // console.log("Signatures: ", signatures);

    // We let to set the code of the Alice's EOA
    // Offchain işlem nonce değişmez
    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1, // !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
    });
    
    const txHash = await aliceClient.writeContract({
        address: alice.address, // Address of contract instance and it same as alice's address
        abi: artifact.abi,
        functionName: 'execute',
        args: [to, value, data, signatures],
        authorizationList: [authorization],
        chain: rpc.chain,
    });

    console.log(`Execute Tx Hash: ${txHash}`);
    const logs = (await rpc.waitForTransactionReceipt({ hash: txHash })).logs;
    console.log(parseEventLogs({
        abi: artifact.abi,
        logs: logs,
    }))
}

async function aliceHack (to: Hex, value: bigint, data: Hex) : Promise<void> {
    const nonce = await getInternalNonce();

    const domainSeparator = encodePacked(
        ['uint256', 'address', 'address', 'uint256', 'bytes32', 'uint256'],
        [
            BigInt(rpc.chain.id),
            alice.address,
            to,
            value,
            keccak256(data),
            nonce
        ]
    );

    const txHashToSign = keccak256(domainSeparator);

    const sig1 = await alice.signMessage({message: { raw: txHashToSign }});
    const sig2 = await bob.signMessage({message: { raw: txHashToSign }});
    const sig3 = await charlie.signMessage({message: { raw: txHashToSign }});

    const signatures: Hex[] = [
        { address: alice.address, signature: sig1 },
        { address: bob.address, signature: sig1 }, // Alice try to hack the system
        { address: charlie.address, signature: sig3 }
    ].sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase())).map(p => p.signature);

    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1,
    });
    
    const txHash = await aliceClient.writeContract({
        address: alice.address,
        abi: artifact.abi,
        functionName: 'execute',
        args: [to, value, data, signatures],
        authorizationList: [authorization],
        chain: rpc.chain,
    }).catch(error => {
        if (error instanceof BaseError) {
            console.log("Error:", error.shortMessage);
        }
    });
}

async function notEnoughSignature (to: Hex, value: bigint, data: Hex) : Promise<void> {
    const nonce = await getInternalNonce();

    const domainSeparator = encodePacked(
        ['uint256', 'address', 'address', 'uint256', 'bytes32', 'uint256'],
        [
            BigInt(rpc.chain.id),
            alice.address, // Address(this) Alice'tir!
            to,
            value,
            keccak256(data),
            nonce
        ]
    );

    const txHashToSign = keccak256(domainSeparator);

    const sig1 = await alice.signMessage({message: { raw: txHashToSign }});

    const signatures: Hex[] = [
        { address: alice.address, signature: sig1 }, // 1 < threshold = 2
    ].sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase())).map(p => p.signature);

    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1,
    });
    
    const txHash = await aliceClient.writeContract({
        address: alice.address,
        abi: artifact.abi,
        functionName: 'execute',
        args: [to, value, data, signatures],
        authorizationList: [authorization],
        chain: rpc.chain,
    }).catch(error => {
        if (error instanceof BaseError) {
            console.log("Error:", error.shortMessage);
        }
    });
}

async function unknownSigner (to: Hex, value: bigint, data: Hex) : Promise<void> {
    const nonce = await getInternalNonce();

    const domainSeparator = encodePacked(
        ['uint256', 'address', 'address', 'uint256', 'bytes32', 'uint256'],
        [
            BigInt(rpc.chain.id),
            alice.address, // Address(this) Alice'tir!
            to,
            value,
            keccak256(data),
            nonce
        ]
    );

    const txHashToSign = keccak256(domainSeparator);

    const sig1 = await alice.signMessage({message: { raw: txHashToSign }});

    const tempAdress = privateKeyToAccount(generatePrivateKey());
    const sig2 = await tempAdress.signMessage({message: { raw: txHashToSign }});

    const signatures: Hex[] = [
        { address: alice.address, signature: sig1 },
        { address: tempAdress.address, signature: sig2 }, // not owner
    ].sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase())).map(p => p.signature);

    const authorization = await relay.signAuthorization({
        account: alice,
        contractAddress: artifact.address,
        chainId: rpc.chain.id,
        nonce: await rpc.getTransactionCount({ 
            address: alice.address
        }) + 1,
    });
    
    const txHash = await aliceClient.writeContract({
        address: alice.address,
        abi: artifact.abi,
        functionName: 'execute',
        args: [to, value, data, signatures],
        authorizationList: [authorization],
        chain: rpc.chain,
    }).catch(error => {
        if (error instanceof BaseError) {
            console.log("Error:", error.shortMessage);
        }
    });
}

(async function () {
    const to: Hex = '0x5aeb3f9d774d90451eba80155b4c8ddca0e86780';
    const value: bigint = parseEther('0.0001');
    const data: Hex = '0x';
    
    await setup();

    const beforeBalance = await rpc.getBalance({ address: to });

    await execute(to, value, data);
    await aliceHack(to, value, data);
    await notEnoughSignature(to, value, data);
    await unknownSigner(to, value, data);

    const afterBalance = await rpc.getBalance({ address: to });

    console.log(`beforeBalance: ${formatEther(beforeBalance)} ETH`);
    console.log(`afterBalance: ${formatEther(afterBalance)} ETH`);
})();
