-- Original fixture: signature help.
---Adds two numbers.
---@param a number The first number
---@param b number The second number
local function add(a, b)
	return a + b
end

local total = add(1, 2)
local text = string.format("%d of %d", total, 10)
print(add(
