<?xml version="1.0"?>
<!-- Joining orders to the books another document holds, through a key used in that document, and totals by recursion. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:key name="book" match="book" use="@id"/>
  <xsl:key name="by-customer" match="order" use="@customer"/>
  <xsl:variable name="books" select="document('books.xml')"/>
  <xsl:template match="/orders">
    <invoices>
      <xsl:for-each select="order[count(. | key('by-customer', @customer)[1]) = 1]">
        <customer name="{@customer}" orders="{count(key('by-customer', @customer))}"/>
      </xsl:for-each>
      <xsl:apply-templates select="order"/>
    </invoices>
  </xsl:template>
  <xsl:template match="order">
    <invoice ref="{@ref}">
      <xsl:for-each select="line">
        <xsl:variable name="id" select="@book"/>
        <xsl:variable name="quantity" select="@quantity"/>
        <xsl:for-each select="$books">
          <xsl:variable name="book" select="key('book', $id)"/>
          <xsl:choose>
            <xsl:when test="$book">
              <item title="{$book/dc:title}" each="{$book/price}" cost="{format-number($book/price * $quantity, '0.00')}"/>
            </xsl:when>
            <xsl:otherwise><missing book="{$id}"/></xsl:otherwise>
          </xsl:choose>
        </xsl:for-each>
      </xsl:for-each>
      <xsl:call-template name="sum">
        <xsl:with-param name="lines" select="line"/>
      </xsl:call-template>
    </invoice>
  </xsl:template>
  <xsl:template name="sum">
    <xsl:param name="lines"/>
    <xsl:param name="total" select="0"/>
    <xsl:choose>
      <xsl:when test="not($lines)">
        <total><xsl:value-of select="format-number($total, '0.00')"/></total>
      </xsl:when>
      <xsl:otherwise>
        <xsl:variable name="id" select="$lines[1]/@book"/>
        <xsl:variable name="price">
          <xsl:for-each select="$books"><xsl:value-of select="key('book', $id)/price"/></xsl:for-each>
        </xsl:variable>
        <xsl:call-template name="sum">
          <xsl:with-param name="lines" select="$lines[position() &gt; 1]"/>
          <xsl:with-param name="total">
            <xsl:choose>
              <xsl:when test="number($price) = number($price)"><xsl:value-of select="$total + $price * $lines[1]/@quantity"/></xsl:when>
              <xsl:otherwise><xsl:value-of select="$total"/></xsl:otherwise>
            </xsl:choose>
          </xsl:with-param>
        </xsl:call-template>
      </xsl:otherwise>
    </xsl:choose>
  </xsl:template>
</xsl:stylesheet>
