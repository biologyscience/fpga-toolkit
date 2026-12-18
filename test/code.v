module train(
    input wire clk,
    output wire [5:0] led
);

    localparam COUNTER_MAX = (27000000 / 10) - 1;
    localparam BITS = $clog2(COUNTER_MAX);

    reg [BITS:0] counter = 0;
    reg [5:0] led_reg = {5{0}};
    reg [3:0] index = 0;

    assign led = ~led_reg;    

    always @ (posedge clk) begin
        if (counter == COUNTER_MAX) begin
            counter <= 0;
            led_reg[index] <= ~led_reg[index];
            if (index == 5) begin
                index <= 0;
            end
            else begin
                index <= index + 1;
            end
        end
        else begin
            counter <= counter + 1;
        end
    end

endmodule