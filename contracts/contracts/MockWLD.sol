// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
contract MockWLD is ERC20 {
    constructor() ERC20("Mock WLD", "mWLD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}
