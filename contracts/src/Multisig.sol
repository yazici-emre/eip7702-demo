// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract Multisig {
    using ECDSA for bytes32;
    using MessageHashUtils for bytes32;

    // --- EOA Storage Layout ---
    // Bu değişkenler Alice'in EOA adresinin state'ine yazılacak!
    
    mapping(address => bool) public isOwner;
    uint256 public threshold;
    uint256 public nonce; // Replay attack koruması
    bool public initialized;

    // --- Events ---
    event Setup(address[] owners, uint256 threshold);
    event Executed(address target, uint256 value, bytes data, uint256 nonce);
    event Received(address sender, uint256 amount);

    // --- Modifiers ---
    
    // Sadece cüzdanın kendisi (yani EOA) kendini ayarlayabilir.
    modifier onlySelf() {
        require(msg.sender == address(this), "Only self");
        _;
    }

    // --- Setup (Kurulum) ---
    
    /**
     * @notice İlk kullanımda EOA'nın storage'ını ayarlar.
     * EOA'nın kendisi tarafından çağrılmalıdır (Self-call).
     */
    function setup(address[] calldata _owners, uint256 _threshold) external onlySelf {
        require(!initialized, "Already initialized");
        require(_threshold > 0 && _threshold <= _owners.length, "Invalid threshold");

        for (uint256 i = 0; i < _owners.length; i++) {
            require(_owners[i] != address(0), "Invalid owner");
            isOwner[_owners[i]] = true;
        }

        threshold = _threshold;
        initialized = true;

        emit Setup(_owners, _threshold);
    }

    // --- Execution (İşlem Yapma) ---

    /**
     * @notice İmzaları kontrol eder ve işlemi gerçekleştirir.
     * @param target Hedef adres (örn: Uniswap)
     * @param value Gönderilecek ETH
     * @param data Çağrılacak fonksiyon verisi
     * @param signatures İmzalar (bytes olarak birleştirilmiş)
     */
    function execute(
        address target,
        uint256 value,
        bytes calldata data,
        bytes[] calldata signatures
    ) external payable { // I think we dont need to make it payable
        // 1. Yetki Kontrolü: Yeterli sayıda geçerli imza var mı?
        bytes32 txHash = getTransactionHash(target, value, data, nonce);
        _validateSignatures(txHash, signatures);

        // 2. Nonce Artır (Bu işlem tekrar kullanılamasın)
        nonce++;

        // 3. İşlemi Gerçekleştir
        (bool success, bytes memory result) = target.call{value: value}(data);
        if (!success) {
            // Hata mesajını bubble-up yap
            assembly {
                let ptr := mload(0x40)
                returndatacopy(ptr, 0, returndatasize())
                revert(ptr, returndatasize())
            }
        }

        emit Executed(target, value, data, nonce - 1);
    }

    // --- Yardımcı Fonksiyonlar ---

    function getTransactionHash(
        address target, 
        uint256 value, 
        bytes calldata data, 
        uint256 _nonce
    ) public view returns (bytes32) {
        // EIP-712 benzeri yapı, ama basitlik için direkt hashliyoruz.
        // address(this) EOA'nın kendisidir. ChainID replay koruması sağlar.
        return keccak256(abi.encodePacked(
            block.chainid,
            address(this), 
            target,
            value,
            keccak256(data),
            _nonce
        ));
    }

    function _validateSignatures(bytes32 txHash, bytes[] calldata signatures) internal view {
        require(signatures.length >= threshold, "Not enough signatures");
        
        // Hash'i Ethereum Signed Message formatına çevir
        bytes32 ethSignedHash = txHash.toEthSignedMessageHash();

        address lastSigner = address(0);

        for (uint256 i = 0; i < signatures.length; i++) {
            address signer = ethSignedHash.recover(signatures[i]);

            require(isOwner[signer], "Signer is not owner");
            require(signer > lastSigner, "Duplicate or unordered signatures"); // İmza sırası kontrolü (Gas tasarrufu)
            
            lastSigner = signer;
        }
    }

    // EOA'nın ETH alabilmesi için
    receive() external payable {
        emit Received(msg.sender, msg.value);
    }
}